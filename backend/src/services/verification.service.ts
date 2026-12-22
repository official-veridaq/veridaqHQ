import { PrismaClient } from "@prisma/client"
import pino from "pino"
import { decrypt } from "../utils/crypto.js"
import { hashToField, hexToField } from "../utils/field.js"
import { config } from "../config/index.js"
import { BlockchainService } from "./blockchain.service.js"
import { ProofService } from "./proof.service.js"

const log = pino({ name: "verification-service" })
function toBytes32Hex(value: string): string {
  const hex = BigInt(value).toString(16)
  if (hex.length > 64) {
    throw new Error("Groth16 public signal exceeds 32 bytes")
  }
  return `0x${hex.padStart(64, "0")}`
}

function serializeG1(point: [string, string]): string {
  return `0x${point.map((coordinate) => BigInt(coordinate).toString(16).padStart(64, "0")).join("")}`
}

function serializeG2(point: [[string, string], [string, string]]): string {
  // Soroban BN254 expects x_im, x_re, y_im, y_re (CAP-74 / EIP-197).
  const coordinates = [point[0][1], point[0][0], point[1][1], point[1][0]]
  return `0x${coordinates.map((coordinate) => BigInt(coordinate).toString(16).padStart(64, "0")).join("")}`
}


type CreateRequestInput = {
  employerId: string
  institutionOnChainId: string
  matricNumber: string
  claimType: number
  threshold: number
  courseName?: string
}

export class VerificationService {
  private proofSvc: ProofService
  private blockchainSvc: BlockchainService

  constructor(
    private prisma: PrismaClient,
    blockchainSvc?: BlockchainService
  ) {
    this.proofSvc = new ProofService()
    this.blockchainSvc = blockchainSvc ?? new BlockchainService()
  }

  private async findCredentialByMatric(institutionId: string, matricNumber: string) {
    const targetMatricHash = hashToField(matricNumber).toString()

    const credentials = await this.prisma.credential.findMany({
      where: { institutionId },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        commitment: true,
        nullifier: true,
        encryptedData: true,
        encryptedIv: true,
        encryptedTag: true,
        status: true,
      },
    })

    for (const credential of credentials) {
      try {
        const plaintext = decrypt(
          credential.encryptedData,
          credential.encryptedIv,
          credential.encryptedTag
        )
        const attrs = JSON.parse(plaintext) as { matricHash?: string }
        if (attrs.matricHash === targetMatricHash) {
          return credential
        }
      } catch {
        // Skip malformed credential payloads and continue searching.
      }
    }

    return null
  }

  private async reserveEmployerCredit(
    employerId: string
  ): Promise<"FREE" | "PAID" | null> {
    return this.prisma.$transaction(async (tx) => {
      const free = await tx.employer.updateMany({
        where: { id: employerId, freeVerificationsRemaining: { gt: 0 } },
        data: { freeVerificationsRemaining: { decrement: 1 } },
      })
      if (free.count > 0) return "FREE"

      const paid = await tx.employer.updateMany({
        where: { id: employerId, verificationCredits: { gt: 0 } },
        data: { verificationCredits: { decrement: 1 } },
      })
      return paid.count > 0 ? "PAID" : null
    })
  }

  private async refundEmployerCredit(employerId: string, source: "FREE" | "PAID") {
    try {
      await this.prisma.employer.update({
        where: { id: employerId },
        data:
          source === "FREE"
            ? { freeVerificationsRemaining: { increment: 1 } }
            : { verificationCredits: { increment: 1 } },
      })
    } catch (err) {
      log.error({ err, employerId, source }, "Failed to refund reserved verification credit")
    }
  }

  async createRequest(input: CreateRequestInput) {
    const institution = await this.prisma.institution.findUnique({
      where: { onChainId: input.institutionOnChainId },
    })
    if (!institution) {
      return { error: "NOT_FOUND" as const }
    }
    if (!institution.active || !institution.kycApproved) {
      return { error: "INSTITUTION_INACTIVE" as const }
    }
    if (input.claimType === 6 && !input.courseName?.trim()) {
      return { error: "COURSE_NAME_REQUIRED" as const }
    }

    const employer = await this.prisma.employer.findUnique({
      where: { id: input.employerId },
    })
    if (!employer) return { error: "NOT_FOUND" as const }
    if (!employer.active || !employer.kycApproved) {
      return { error: "EMPLOYER_INACTIVE" as const }
    }

    const credential = await this.findCredentialByMatric(institution.id, input.matricNumber)

    if (!credential) return { error: "NOT_FOUND" as const }
    if (credential.status === "REVOKED") return { error: "REVOKED" as const }

    try {
      const revoked = await this.blockchainSvc.isRevoked(credential.nullifier)
      if (revoked) return { error: "REVOKED" as const }
    } catch (err) {
      log.error({ err }, "Failed to check on-chain revocation status")
      return { error: "REVOCATION_CHECK_FAILED" as const }
    }

    try {
      const employerInitialised = await this.blockchainSvc.isEmployerInitialised(employer.walletAddress)
      if (!employerInitialised) return { error: "EMPLOYER_NOT_INITIALISED" as const }
    } catch (err) {
      log.error({ err, employerId: employer.id }, "Failed to check employer Soroban registration")
      return { error: "EMPLOYER_NOT_INITIALISED" as const }
    }

    const claimDef = await this.prisma.claimDefinition.findFirst({
      where: {
        institutionId: institution.id,
        claimCode: input.claimType,
        active: true,
      },
    })
    if (!claimDef) return { error: "CLAIM_NOT_SUPPORTED" as const }

    const isManual = claimDef.reviewType === "MANUAL"
    if (input.claimType === 6 && !isManual) {
      return { error: "CLAIM_NOT_SUPPORTED" as const }
    }
    let institutionKey: string | undefined

    if (!isManual) {
      if (
        !institution.institutionKeyEncrypted ||
        !institution.institutionKeyIv ||
        !institution.institutionKeyTag
      ) {
        return { error: "INSTITUTION_KEY_MISSING" as const }
      }

      try {
        const institutionKeyHex = decrypt(
          institution.institutionKeyEncrypted,
          institution.institutionKeyIv,
          institution.institutionKeyTag
        )
        institutionKey = hexToField(institutionKeyHex).toString()
      } catch (err) {
        log.error({ err, institutionId: institution.id }, "Failed to decrypt institution key")
        return { error: "INSTITUTION_KEY_INVALID" as const }
      }
    }

    const creditSource = await this.reserveEmployerCredit(input.employerId)
    if (!creditSource) return { error: "NO_VERIFICATIONS_REMAINING" as const }

    let request
    try {
      request = await this.prisma.verificationRequest.create({
        data: {
          employerId: input.employerId,
          institutionId: institution.id,
          credentialId: credential.id,
          matricNumber: input.matricNumber,
          courseName: input.courseName?.trim() || null,
          claimType: input.claimType,
          threshold: input.threshold,
          status: isManual ? "AWAITING_INSTITUTION" : "PROCESSING",
        },
      })
    } catch (err) {
      await this.refundEmployerCredit(input.employerId, creditSource)
      throw err
    }

    if (!isManual && institutionKey) {
      this.runProofGeneration(
        request.id,
        credential,
        institutionKey,
        employer.walletAddress,
        creditSource,
        input
      ).catch((err) => {
        log.error({ err, requestId: request.id }, "Proof generation failed")
      })
    }

    return { requestId: request.id, status: request.status }
  }

  async runProofGeneration(
    requestId: string,
    credential: {
      id: string
      commitment: string
      nullifier: string
      encryptedData: string
      encryptedIv: string
      encryptedTag: string
    },
    institutionKey: string,
    employerAddress: string,
    creditSource: "FREE" | "PAID",
    input: CreateRequestInput
  ) {
    try {
      const { proof, publicSignals } = await this.proofSvc.generateProof(
        credential.encryptedData,
        credential.encryptedIv,
        credential.encryptedTag,
        institutionKey,
        {
          commitment: credential.commitment,
          nullifier: credential.nullifier,
          claimType: input.claimType,
          threshold: input.threshold,
        }
      )

      // Verify locally before submitting a state-changing Soroban transaction.
      const locallyVerified = await this.proofSvc.verifyProofLocally(
        proof,
        publicSignals,
        config.VERIFICATION_KEY_PATH
      )
      if (!locallyVerified) {
        await this.prisma.verificationRequest.updateMany({
          where: { id: requestId },
          data: {
            status: "FAILED",
            result: "CLAIM_NOT_SATISFIED",
            completedAt: new Date(),
          },
        })
        await this.refundEmployerCredit(input.employerId, creditSource)
        return
      }
      if (publicSignals.length !== 4) {
        throw new Error(`Expected 4 public signals, got ${publicSignals.length}`)
      }

      const [commitmentSignal, nullifierSignal, claimTypeSignal, thresholdSignal] =
        publicSignals
      if (!commitmentSignal || !nullifierSignal || !claimTypeSignal || !thresholdSignal) {
        throw new Error("Missing public signals for Soroban verification")
      }

      const { txHash, verified } = await this.blockchainSvc.requestVerification(
        employerAddress,
        input.institutionOnChainId,
        credential.nullifier,
        input.claimType,
        input.threshold,
        serializeG1(proof.pi_a),
        serializeG2(proof.pi_b),
        serializeG1(proof.pi_c),
        toBytes32Hex(commitmentSignal),
        toBytes32Hex(nullifierSignal),
        toBytes32Hex(claimTypeSignal),
        toBytes32Hex(thresholdSignal)
      )

      await this.prisma.verificationRequest.updateMany({
        where: { id: requestId },
        data: {
          status: "COMPLETED",
          result: verified ? "VERIFIED" : "CLAIM_NOT_SATISFIED",
          proofJson: JSON.stringify({
            proof,
            publicSignals,
            method: config.USE_MOCK_BLOCKCHAIN ? "MOCK_DEMO" : "GROTH16_ZKP",
          }),
          txHash,
          completedAt: new Date(),
        },
      })
    } catch (err) {
      log.error({ err, requestId }, "Proof generation or Soroban verification failed")
      await this.prisma.verificationRequest.updateMany({
        where: { id: requestId },
        data: {
          status: "FAILED",
          result: null,
          completedAt: new Date(),
        },
      })
      await this.refundEmployerCredit(input.employerId, creditSource)
    }
  }

  private getVerificationMethod(proofJson: string | null, status: string) {
    if (status === "AWAITING_INSTITUTION") return "MANUAL_INSTITUTION_REVIEW"
    if (!proofJson) return "GROTH16_ZKP"

    try {
      const metadata = JSON.parse(proofJson) as { method?: string }
      if (metadata.method === "MANUAL_INSTITUTION_REVIEW") return "MANUAL_INSTITUTION_REVIEW"
      if (metadata.method === "MOCK_DEMO") return "MOCK_DEMO"
      return "GROTH16_ZKP"
    } catch {
      return "GROTH16_ZKP"
    }
  }

  async getRequest(requestId: string, employerId: string) {
    const request = await this.prisma.verificationRequest.findFirst({
      where: { id: requestId, employerId },
      select: {
        id: true,
        status: true,
        result: true,
        claimType: true,
        courseName: true,
        threshold: true,
        createdAt: true,
        completedAt: true,
        proofJson: true,
        institution: {
          select: {
            name: true,
            active: true,
            deactivatedAt: true,
            deactivationReason: true,
          },
        },
      },
    })
    if (!request) return null

    const { proofJson, ...safeRequest } = request
    return {
      ...safeRequest,
      verificationMethod: this.getVerificationMethod(proofJson, request.status),
    }
  }

  async getHistory(employerId: string, page: number, limit: number) {
    const skip = (page - 1) * limit
    const total = await this.prisma.verificationRequest.count({ where: { employerId } })
    const items = await this.prisma.verificationRequest.findMany({
      where: { employerId },
      orderBy: { createdAt: "desc" },
      skip,
      take: limit,
      select: {
        id: true,
        status: true,
        result: true,
        claimType: true,
        courseName: true,
        createdAt: true,
        completedAt: true,
        proofJson: true,
        institution: {
          select: {
            name: true,
            onChainId: true,
            active: true,
            deactivatedAt: true,
            deactivationReason: true,
          },
        },
      },
    })

    return {
      total,
      page,
      limit,
      items: items.map(({ proofJson, ...item }) => ({
        ...item,
        verificationMethod: this.getVerificationMethod(proofJson, item.status),
      })),
    }
  }

  async getActiveInstitutions() {
    const insts = await this.prisma.institution.findMany({
      where: { active: true, kycApproved: true },
      select: {
        id: true,
        onChainId: true,
        name: true,
        tier: true,
        claims: {
          where: { active: true },
          select: { id: true, label: true, claimCode: true, threshold: true },
        },
      },
    })
    return insts
  }
}
