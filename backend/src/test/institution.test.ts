/**
 * InstitutionService unit tests.
 *
 * Uses the seeded institution from prisma/seed.ts.
 * BlockchainService is replaced by the mock.
 * Skipped when no database is available.
 */

import { PrismaClient } from "@prisma/client"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { InstitutionService } from "../services/institution.service.js"
import { encrypt } from "../utils/crypto.js"
import { hashToField } from "../utils/field.js"
import { BlockchainService } from "./mocks/blockchain.service.js"

let prisma: PrismaClient
let instSvc: InstitutionService | undefined
let institutionId: string
let testClaimId: string | null = null
let testCredentialNullifier: string | null = null
let manualRequestId: string | null = null
let manualCredentialNullifier: string | null = null
let manualBatchId: string | null = null

beforeAll(async () => {
  prisma = new PrismaClient()
  try {
    await prisma.$connect()
    const inst = await prisma.institution.findUnique({
      where: { email: "futminna@veridaq.xyz" },
      select: { id: true },
    })
    if (!inst) throw new Error("Seed institution not found — run pnpm db:seed first")
    institutionId = inst.id

    const mockBlockchain =
      new BlockchainService() as unknown as import("../services/blockchain.service.js").BlockchainService
    instSvc = new InstitutionService(prisma, mockBlockchain)
  } catch (err) {
    if (process.env.CI === "true") throw err
    // Database not available — local database-dependent tests are skipped.
  }
})

afterAll(async () => {
  if (!instSvc) return
  if (testClaimId) {
    await prisma.claimDefinition.deleteMany({ where: { id: testClaimId } }).catch(() => {})
  }
  if (manualRequestId) {
    await prisma.verificationRequest.deleteMany({ where: { id: manualRequestId } }).catch(() => {})
  }
  if (manualCredentialNullifier) {
    await prisma.credential
      .deleteMany({ where: { nullifier: manualCredentialNullifier } })
      .catch(() => {})
  }
  if (manualBatchId) {
    await prisma.batch.deleteMany({ where: { id: manualBatchId } }).catch(() => {})
  }
  if (testCredentialNullifier) {
    await prisma.credential
      .deleteMany({ where: { nullifier: testCredentialNullifier } })
      .catch(() => {})
  }
  await prisma.$disconnect()
})

// ── Batch listing ─────────────────────────────────────────────────────────────

describe("InstitutionService.listBatches", () => {
  it("returns a paginated result", async () => {
    if (!instSvc) return
    const result = await instSvc.listBatches(institutionId, 1, 10)
    expect(typeof result.total).toBe("number")
    expect(Array.isArray(result.items)).toBe(true)
    expect(result.page).toBe(1)
    expect(result.limit).toBe(10)
  })
})

// ── Claim definitions ─────────────────────────────────────────────────────────

describe("InstitutionService.listClaims", () => {
  it("returns the seeded claim definitions", async () => {
    if (!instSvc) return
    const claims = await instSvc.listClaims(institutionId)
    expect(Array.isArray(claims)).toBe(true)
    expect(claims.length).toBeGreaterThanOrEqual(6)
    const codes = claims.map((c) => c.claimCode)
    expect(codes).toContain(1)
    expect(codes).toContain(4)
  })
})

describe("InstitutionService.createClaim", () => {
  it("creates a new claim definition", async () => {
    if (!instSvc) return
    const claim = await instSvc.createClaim(institutionId, {
      label: "Test Claim",
      claimCode: 5,
      threshold: 400,
      reviewType: "AUTO",
    })
    if ("error" in claim) throw new Error(claim.error)
    expect(claim.id).toBeTruthy()
    expect(claim.label).toBe("Test Claim")
    expect(claim.threshold).toBe(400)
    testClaimId = claim.id
  })
})

describe("InstitutionService.updateClaim", () => {
  it("updates the label of an existing claim", async () => {
    if (!instSvc || !testClaimId) return
    const updated = await instSvc.updateClaim(testClaimId, institutionId, {
      label: "Updated Test Claim",
    })
    if (!updated || "error" in updated) throw new Error("Claim update failed")
    expect(updated.label).toBe("Updated Test Claim")
  })

  it("requires manual review for course-specific claims", async () => {
    if (!instSvc) return
    const result = await instSvc.createClaim(institutionId, {
      label: "Unsafe Course Claim",
      claimCode: 6,
      threshold: 0,
      reviewType: "AUTO",
    })
    expect("error" in result).toBe(true)
  })

  it("does not allow an automatic claim to be changed into course-specific code 6", async () => {
    if (!instSvc || !testClaimId) return
    const result = await instSvc.updateClaim(testClaimId, institutionId, {
      claimCode: 6,
    })
    expect(result && "error" in result).toBe(true)
  })

  it("returns null when the claim does not belong to the institution", async () => {
    if (!instSvc) return
    const result = await instSvc.updateClaim("nonexistent-id", institutionId, {
      label: "Should not update",
    })
    expect(result).toBeNull()
  })
})

// ── Credential revocation ─────────────────────────────────────────────────────

describe("InstitutionService.revokeCredential", () => {
  beforeAll(async () => {
    if (!instSvc) return
    const nullifier = "0x" + "ee".repeat(32)
    testCredentialNullifier = nullifier

    let batch = await prisma.batch.findFirst({ where: { institutionId } })
    if (!batch) {
      batch = await prisma.batch.create({
        data: { institutionId, status: "CONFIRMED", studentCount: 1, graduationYear: 2024 },
      })
    }

    const plaintext = JSON.stringify({
      nameHash: hashToField("Revoke Test Student").toString(),
      matricHash: hashToField("REVOKE/2024/CS/001").toString(),
      cgpa: 380,
      classification: 3,
      courseHash: hashToField("Engineering").toString(),
      graduationYear: 2024,
      blindingFactor: "111",
    })
    const { encryptedData, encryptedIv, encryptedTag } = encrypt(plaintext)

    await prisma.credential.upsert({
      where: { nullifier },
      update: {},
      create: {
        batchId: batch.id,
        institutionId,
        commitment: "0x" + "ff".repeat(32),
        nullifier,
        encryptedData,
        encryptedIv,
        encryptedTag,
        graduationYear: 2024,
        status: "ACTIVE",
      },
    })
  })

  it("revokes a credential that belongs to the institution", async () => {
    if (!instSvc || !testCredentialNullifier) return
    const result = await instSvc.revokeCredential(institutionId, testCredentialNullifier, 1)
    expect(result.ok).toBe(true)

    const cred = await prisma.credential.findUnique({
      where: { nullifier: testCredentialNullifier },
    })
    expect(cred?.status).toBe("REVOKED")
  })

  it("returns an error when revoking an already-revoked credential", async () => {
    if (!instSvc || !testCredentialNullifier) return
    const result = await instSvc.revokeCredential(institutionId, testCredentialNullifier, 1)
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/already revoked/i)
  })

  it("returns an error when the nullifier does not exist", async () => {
    if (!instSvc) return
    const result = await instSvc.revokeCredential(institutionId, "0x" + "00".repeat(32), 1)
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/not found/i)
  })
})

// ── Manual verification decisions ─────────────────────────────────────────────

describe("InstitutionService.approveVerification", () => {
  it("records an institution attestation without generating a ZK proof", async () => {
    if (!instSvc) return

    const batch = await prisma.batch.create({
      data: {
        institutionId,
        status: "CONFIRMED",
        studentCount: 1,
        graduationYear: 2024,
      },
    })
    manualBatchId = batch.id
    const nullifier = "0x" + "dd".repeat(32)
    manualCredentialNullifier = nullifier
    const { encryptedData, encryptedIv, encryptedTag } = encrypt(
      JSON.stringify({
        nameHash: hashToField("Manual Review Student").toString(),
        matricHash: hashToField("MANUAL/2024/CS/001").toString(),
        cgpa: 380,
        classification: 3,
        courseHash: hashToField("Operating Systems").toString(),
        graduationYear: 2024,
        blindingFactor: "222",
      })
    )
    const credential = await prisma.credential.create({
      data: {
        batchId: batch.id,
        institutionId,
        commitment: "0x" + "cc".repeat(32),
        nullifier,
        encryptedData,
        encryptedIv,
        encryptedTag,
        graduationYear: 2024,
        status: "ACTIVE",
      },
    })
    const employer = await prisma.employer.findUnique({
      where: { email: "firstbank@veridaq.xyz" },
      select: { id: true },
    })
    if (!employer) throw new Error("Seed employer not found")

    const request = await prisma.verificationRequest.create({
      data: {
        employerId: employer.id,
        institutionId,
        credentialId: credential.id,
        matricNumber: "MANUAL/2024/CS/001",
        courseName: "Operating Systems",
        claimType: 6,
        threshold: 0,
        status: "AWAITING_INSTITUTION",
      },
    })
    manualRequestId = request.id

    const result = await instSvc.approveVerification(request.id, institutionId)
    expect(result.ok).toBe(true)

    const updated = await prisma.verificationRequest.findUnique({
      where: { id: request.id },
    })
    expect(updated?.status).toBe("COMPLETED")
    expect(updated?.result).toBe("VERIFIED")
    expect(updated?.txHash).toBeNull()
    const metadata = JSON.parse(updated?.proofJson ?? "{}")
    expect(metadata.method).toBe("MANUAL_INSTITUTION_REVIEW")
    expect(metadata.decision).toBe("APPROVED")
    expect(metadata.courseName).toBe("Operating Systems")
  })
})

// ── Dashboard stats ───────────────────────────────────────────────────────────

describe("InstitutionService.getDashboardStats", () => {
  it("returns numeric stats for the institution", async () => {
    if (!instSvc) return
    const stats = await instSvc.getDashboardStats(institutionId)
    expect(typeof stats.totalCredentials).toBe("number")
    expect(typeof stats.requestsThisMonth).toBe("number")
    expect(typeof stats.pendingManual).toBe("number")
    expect(stats.tier).toBeDefined()
  })
})

// ── Profile ───────────────────────────────────────────────────────────────────

describe("InstitutionService.getProfile", () => {
  it("returns the institution profile", async () => {
    if (!instSvc) return
    const profile = await instSvc.getProfile(institutionId)
    expect(profile?.email).toBe("futminna@veridaq.xyz")
    expect(profile?.name).toBeTruthy()
  })
})
