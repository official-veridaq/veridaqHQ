import "dotenv/config"
import { PrismaClient } from "@prisma/client"
import { BlockchainService } from "../src/services/blockchain.service.js"
import { ProofService } from "../src/services/proof.service.js"
import { decrypt } from "../src/utils/crypto.js"
import { hexToField } from "../src/utils/field.js"

const prisma = new PrismaClient()

async function main() {
  const nullifier = process.env.TEST_CREDENTIAL_NULLIFIER
  if (!nullifier) {
    throw new Error(
      "Set TEST_CREDENTIAL_NULLIFIER to a credential nullifier from your test database."
    )
  }

  const credential = await prisma.credential.findUnique({ where: { nullifier } })
  if (!credential) throw new Error("The requested test credential was not found.")

  const institution = await prisma.institution.findUnique({
    where: { id: credential.institutionId },
  })
  if (
    !institution?.institutionKeyEncrypted ||
    !institution.institutionKeyIv ||
    !institution.institutionKeyTag
  ) {
    throw new Error("The credential's institution does not have a usable proof key.")
  }

  const institutionKeyHex = decrypt(
    institution.institutionKeyEncrypted,
    institution.institutionKeyIv,
    institution.institutionKeyTag
  )
  const institutionKey = hexToField(institutionKeyHex).toString()
  const claimType = Number(process.env.TEST_CLAIM_TYPE ?? "1")
  const threshold = Number(process.env.TEST_THRESHOLD ?? "0")

  if (!Number.isInteger(claimType) || claimType < 1 || claimType > 6) {
    throw new Error("TEST_CLAIM_TYPE must be an integer from 1 to 6.")
  }
  if (!Number.isInteger(threshold) || threshold < 0 || threshold > 500) {
    throw new Error("TEST_THRESHOLD must be an integer from 0 to 500.")
  }

  const proofSvc = new ProofService()
  const blockchainSvc = new BlockchainService()
  const { proof, publicSignals } = await proofSvc.generateProof(
    credential.encryptedData,
    credential.encryptedIv,
    credential.encryptedTag,
    institutionKey,
    {
      commitment: credential.commitment,
      nullifier: credential.nullifier,
      claimType,
      threshold,
    }
  )

  const locallyVerified = await proofSvc.verifyProofLocally(
    proof,
    publicSignals,
    process.env.VERIFICATION_KEY_PATH ?? "circuits/build/verification_key.json"
  )
  if (!locallyVerified) throw new Error("The generated proof failed local verification.")
  if (publicSignals.length !== 4) {
    throw new Error(`Expected four public signals; received ${publicSignals.length}.`)
  }

  const a: [bigint, bigint] = [BigInt(proof.pi_a[0]), BigInt(proof.pi_a[1])]
  const b: [[bigint, bigint], [bigint, bigint]] = [
    [BigInt(proof.pi_b[0][1]), BigInt(proof.pi_b[0][0])],
    [BigInt(proof.pi_b[1][1]), BigInt(proof.pi_b[1][0])],
  ]
  const c: [bigint, bigint] = [BigInt(proof.pi_c[0]), BigInt(proof.pi_c[1])]
  const publicInputs: [bigint, bigint, bigint, bigint] = [
    BigInt(publicSignals[0]),
    BigInt(publicSignals[1]),
    BigInt(publicSignals[2]),
    BigInt(publicSignals[3]),
  ]

  const verified = await blockchainSvc.verifyProof(a, b, c, publicInputs)
  console.info("Local proof verification: passed")
  console.info("Soroban proof simulation:", verified ? "passed" : "rejected")
}

main()
  .catch((err) => {
    console.error("On-chain verification diagnostic failed:", err)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
