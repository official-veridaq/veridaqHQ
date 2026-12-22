/**
 * VerificationService unit tests.
 *
 * Uses the seeded institution (futminna) and employer (firstbank) from
 * prisma/seed.ts. The BlockchainService is replaced by the mock so no
 * real RPC calls are made.
 *
 * ProofService is also mocked because the circuit WASM/zkey files are not
 * available in the CI environment.
 * Skipped when no database is available.
 */

import { PrismaClient } from "@prisma/client"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { VerificationService } from "../services/verification.service.js"
import { encrypt } from "../utils/crypto.js"
import { hashToField } from "../utils/field.js"
import { BlockchainService } from "./mocks/blockchain.service.js"

type RealBlockchainService = import("../services/blockchain.service.js").BlockchainService

// Mock ProofService so we never touch the circuit files in tests
vi.mock("../services/proof.service.js", () => ({
  ProofService: class {
    async generateProof() {
      return {
        proof: {
          pi_a: ["1", "2"],
          pi_b: [
            ["3", "4"],
            ["5", "6"],
          ],
          pi_c: ["7", "8"],
        },
        publicSignals: ["1", "2", "3", "4"],
      }
    }
    async verifyProofLocally() {
      return true
    }
  },
}))

let prisma: PrismaClient
let verifySvc: VerificationService | undefined
let institutionId: string
let employerId: string
let employerWalletAddress: string
let institutionOnChainId: string

beforeAll(async () => {
  prisma = new PrismaClient()
  try {
    await prisma.$connect()
    const inst = await prisma.institution.findUnique({
      where: { email: "futminna@veridaq.xyz" },
      select: { id: true, onChainId: true },
    })
    if (!inst) throw new Error("Seed institution not found — run pnpm db:seed first")
    institutionId = inst.id
    institutionOnChainId = inst.onChainId

    const emp = await prisma.employer.findUnique({
      where: { email: "firstbank@veridaq.xyz" },
      select: { id: true, walletAddress: true },
    })
    if (!emp) throw new Error("Seed employer not found — run pnpm db:seed first")
    employerId = emp.id
    employerWalletAddress = emp.walletAddress

    const mockBlockchain =
      new BlockchainService() as unknown as import("../services/blockchain.service.js").BlockchainService
    verifySvc = new VerificationService(prisma, mockBlockchain)
  } catch (err) {
    if (process.env.CI === "true") throw err
    // Database not available — local database-dependent tests are skipped.
  }
})

afterAll(async () => {
  if (verifySvc) {
    await prisma.employer.update({
      where: { id: employerId },
      data: { freeVerificationsRemaining: 3, verificationCredits: 0 },
    })
  }
  await prisma?.$disconnect()
})

describe("VerificationService.getActiveInstitutions", () => {
  it("returns the seeded institution with its claim definitions", async () => {
    if (!verifySvc) return
    const insts = await verifySvc.getActiveInstitutions()
    expect(Array.isArray(insts)).toBe(true)
    const futminna = insts.find((i) => i.id === institutionId)
    expect(futminna).toBeDefined()
    expect(futminna?.claims.length).toBeGreaterThan(0)
  })
})

describe("VerificationService.createRequest — error paths", () => {
  it("returns NOT_FOUND for an unknown institution on-chain ID", async () => {
    if (!verifySvc) return
    const result = await verifySvc.createRequest({
      employerId,
      institutionOnChainId: "0x" + "0".repeat(64),
      matricNumber: "FUT/2020/CS/001",
      claimType: 1,
      threshold: 0,
    })
    expect(result.error).toBe("NOT_FOUND")
  })

  it("returns NOT_FOUND when the matric number has no matching credential", async () => {
    if (!verifySvc) return
    const result = await verifySvc.createRequest({
      employerId,
      institutionOnChainId,
      matricNumber: "NONEXISTENT/9999/XX/999",
      claimType: 1,
      threshold: 0,
    })
    expect(result.error).toBe("NOT_FOUND")
  })
})

describe("VerificationService.createRequest — with a real credential", () => {
  let credentialNullifier: string

  beforeAll(async () => {
    if (!verifySvc) return
    const matricNumber = "TEST/2024/CS/001"
    const matricHash = hashToField(matricNumber).toString()

    const plaintext = JSON.stringify({
      nameHash: hashToField("Test Student").toString(),
      matricHash,
      cgpa: 420,
      classification: 3,
      courseHash: hashToField("Computer Science").toString(),
      graduationYear: 2024,
      blindingFactor: "123456789",
    })

    const { encryptedData, encryptedIv, encryptedTag } = encrypt(plaintext)

    const commitment = "0x" + "ab".repeat(32)
    const nullifier = "0x" + "cd".repeat(32)
    credentialNullifier = nullifier

    let batch = await prisma.batch.findFirst({ where: { institutionId } })
    if (!batch) {
      batch = await prisma.batch.create({
        data: {
          institutionId,
          status: "CONFIRMED",
          studentCount: 1,
          graduationYear: 2024,
        },
      })
    }

    await prisma.credential.upsert({
      where: { nullifier },
      update: {},
      create: {
        batchId: batch.id,
        institutionId,
        commitment,
        nullifier,
        encryptedData,
        encryptedIv,
        encryptedTag,
        graduationYear: 2024,
        status: "ACTIVE",
      },
    })
  })

  it("creates a PROCESSING request for an AUTO claim", async () => {
    if (!verifySvc) return
    const result = await verifySvc.createRequest({
      employerId,
      institutionOnChainId,
      matricNumber: "TEST/2024/CS/001",
      claimType: 1,
      threshold: 0,
    })

    expect("error" in result).toBe(false)
    if ("requestId" in result) {
      expect(result.requestId).toBeTruthy()
      expect(["PROCESSING", "AWAITING_INSTITUTION"]).toContain(result.status)
      await prisma.verificationRequest.delete({ where: { id: result.requestId } })
    }
  })

  it("persists course details and queues course claims for manual review", async () => {
    if (!verifySvc) return

    const result = await verifySvc.createRequest({
      employerId,
      institutionOnChainId,
      matricNumber: "TEST/2024/CS/001",
      claimType: 6,
      threshold: 0,
      courseName: "Operating Systems",
    })

    expect("requestId" in result).toBe(true)
    if (!("requestId" in result)) throw new Error("Course claim request was not created")
    expect(result.status).toBe("AWAITING_INSTITUTION")
    const requestId = result.requestId
    const request = await prisma.verificationRequest.findUnique({
      where: { id: requestId },
    })
    expect(request?.courseName).toBe("Operating Systems")
    expect(request?.status).toBe("AWAITING_INSTITUTION")
    await prisma.verificationRequest.delete({ where: { id: requestId } })
  })

  it("rejects verification when the employer has no remaining credits", async () => {
    if (!verifySvc) return
    await prisma.employer.update({
      where: { id: employerId },
      data: { freeVerificationsRemaining: 0, verificationCredits: 0 },
    })
    const result = await verifySvc.createRequest({
      employerId,
      institutionOnChainId,
      matricNumber: "TEST/2024/CS/001",
      claimType: 1,
      threshold: 0,
    })
    expect(result.error).toBe("NO_VERIFICATIONS_REMAINING")
    await prisma.employer.update({
      where: { id: employerId },
      data: { freeVerificationsRemaining: 3, verificationCredits: 0 },
    })
  })

  it("fails closed when the on-chain revocation check is unavailable", async () => {
    if (!verifySvc) return

    const failingBlockchain = new BlockchainService()
    vi.spyOn(failingBlockchain, "isRevoked").mockRejectedValue(new Error("Soroban RPC unavailable"))
    const service = new VerificationService(
      prisma,
      failingBlockchain as unknown as RealBlockchainService
    )
    const result = await service.createRequest({
      employerId,
      institutionOnChainId,
      matricNumber: "TEST/2024/CS/001",
      claimType: 1,
      threshold: 0,
    })

    expect(result.error).toBe("REVOCATION_CHECK_FAILED")
    expect(result).not.toHaveProperty("requestId")
  })

  it("records the Soroban transaction for a verified automated claim", async () => {
    if (!verifySvc) return
    const credential = await prisma.credential.findUnique({ where: { nullifier: credentialNullifier } })
    if (!credential) throw new Error("Test credential was not created")
    const request = await prisma.verificationRequest.create({
      data: {
        employerId, institutionId, credentialId: credential.id,
        matricNumber: "TEST/2024/CS/001", claimType: 1, threshold: 0, status: "PROCESSING",
      },
    })
    await prisma.employer.update({
      where: { id: employerId },
      data: { freeVerificationsRemaining: { decrement: 1 } },
    })
    const blockchain = new BlockchainService()
    const submit = vi.spyOn(blockchain, "requestVerification").mockResolvedValue({
      txHash: "soroban-testnet-tx", verified: true,
    })
    const service = new VerificationService(prisma, blockchain as unknown as RealBlockchainService)
    await service.runProofGeneration(request.id, credential, "123456", employerWalletAddress, "FREE", {
      employerId, institutionOnChainId, matricNumber: "TEST/2024/CS/001", claimType: 1, threshold: 0,
    })
    const updated = await prisma.verificationRequest.findUnique({ where: { id: request.id } })
    expect(submit).toHaveBeenCalledOnce()
    expect(updated?.status).toBe("COMPLETED")
    expect(updated?.result).toBe("VERIFIED")
    expect(updated?.txHash).toBe("soroban-testnet-tx")
    await prisma.verificationRequest.delete({ where: { id: request.id } })
  })

  it("does not report a failed claim when the verifier RPC is unavailable", async () => {
    if (!verifySvc) return

    const credential = await prisma.credential.findUnique({
      where: { nullifier: credentialNullifier },
    })
    if (!credential) throw new Error("Test credential was not created")

    const request = await prisma.verificationRequest.create({
      data: {
        employerId,
        institutionId,
        credentialId: credential.id,
        matricNumber: "TEST/2024/CS/001",
        claimType: 1,
        threshold: 0,
        status: "PROCESSING",
      },
    })

    await prisma.employer.update({
      where: { id: employerId },
      data: { freeVerificationsRemaining: { decrement: 1 } },
    })
    const failingBlockchain = new BlockchainService()
    vi.spyOn(failingBlockchain, "requestVerification").mockRejectedValue(
      new Error("Soroban RPC unavailable")
    )
    const service = new VerificationService(
      prisma,
      failingBlockchain as unknown as RealBlockchainService
    )

    await service.runProofGeneration(request.id, credential, "123456", employerWalletAddress, "FREE", {
      employerId,
      institutionOnChainId,
      matricNumber: "TEST/2024/CS/001",
      claimType: 1,
      threshold: 0,
    })

    const updated = await prisma.verificationRequest.findUnique({
      where: { id: request.id },
    })
    expect(updated?.status).toBe("FAILED")
    expect(updated?.result).toBeNull()
    await prisma.verificationRequest.delete({ where: { id: request.id } })
  })

  it("returns REVOKED when the credential is revoked in the database", async () => {
    if (!verifySvc) return
    await prisma.credential.update({
      where: { nullifier: credentialNullifier },
      data: { status: "REVOKED" },
    })

    const result = await verifySvc.createRequest({
      employerId,
      institutionOnChainId,
      matricNumber: "TEST/2024/CS/001",
      claimType: 1,
      threshold: 0,
    })

    expect(result.error).toBe("REVOKED")

    await prisma.credential.update({
      where: { nullifier: credentialNullifier },
      data: { status: "ACTIVE" },
    })
  })
})

describe("VerificationService.getHistory", () => {
  it("returns a paginated list for the employer", async () => {
    if (!verifySvc) return
    const result = await verifySvc.getHistory(employerId, 1, 10)
    expect(typeof result.total).toBe("number")
    expect(Array.isArray(result.items)).toBe(true)
    expect(result.page).toBe(1)
    expect(result.limit).toBe(10)
  })
})
