/**
 * Registers the real Circom Groth16 verification key on the configured
 * Soroban verifier contract. Requires a Stellar CLI identity in the local
 * key store; no secret key is read from or written to this script.
 *
 * Required: ZK_VERIFIER_ID
 * Optional: STELLAR_SOURCE, STELLAR_RPC_URL, STELLAR_NETWORK_PASSPHRASE, VK_HASH
 */
import { readFileSync } from "node:fs"
import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import { Keypair } from "@stellar/stellar-sdk"

function g1Hex(x: string, y: string): string {
  return BigInt(x).toString(16).padStart(64, "0") + BigInt(y).toString(16).padStart(64, "0")
}

function g2Hex(coords: string[][]): string {
  // SnarkJS: [[x_re, x_im], [y_re, y_im], [1, 0]]
  // CAP-74/EIP-197: x_c1 || x_c0 || y_c1 || y_c0
  return (
    BigInt(coords[0][1]).toString(16).padStart(64, "0") +
    BigInt(coords[0][0]).toString(16).padStart(64, "0") +
    BigInt(coords[1][1]).toString(16).padStart(64, "0") +
    BigInt(coords[1][0]).toString(16).padStart(64, "0")
  )
}

function main() {
  const verifierId = process.env.ZK_VERIFIER_ID
  const source = process.env.STELLAR_SOURCE ?? "veridaq-admin"
  const adminSecret = process.env.PLATFORM_ADMIN_SECRET_KEY
  if (!adminSecret) throw new Error("PLATFORM_ADMIN_SECRET_KEY is required.")
  const args = process.argv.slice(2)
  const validateOnly = args.includes("--validate-only")
  const rpcUrl = process.env.STELLAR_RPC_URL ?? "https://soroban-testnet.stellar.org"
  const networkPassphrase =
    process.env.STELLAR_NETWORK_PASSPHRASE ?? "Test SDF Network ; September 2015"
  const vkPath = args.find((arg) => !arg.startsWith("--")) ?? "circuits/build/verification_key.json"
  const vkText = readFileSync(vkPath, "utf8")
  const vk = JSON.parse(vkText)

  if (vk.protocol !== "groth16" || vk.curve !== "bn128" || vk.nPublic !== 4) {
    throw new Error("Expected a Groth16 BN254 verification key with exactly four public inputs.")
  }
  if (!Array.isArray(vk.IC) || vk.IC.length !== 5) {
    throw new Error(`Expected five IC points for four public inputs; got ${vk.IC?.length}.`)
  }

  const alpha = g1Hex(vk.vk_alpha_1[0], vk.vk_alpha_1[1])
  const beta = g2Hex(vk.vk_beta_2)
  const gamma = g2Hex(vk.vk_gamma_2)
  const delta = g2Hex(vk.vk_delta_2)
  const ic = vk.IC.map((point: string[]) => g1Hex(point[0], point[1]))
  const computedHash = createHash("sha256").update(vkText).digest("hex")
  const configuredHash = process.env.VK_HASH?.toLowerCase()
  if (configuredHash && configuredHash !== computedHash) {
    throw new Error(
      `VK_HASH mismatch: configured ${configuredHash}, computed ${computedHash}. Update backend VK_HASH to the computed value.`
    )
  }

  const adminKey = execFileSync("stellar", ["keys", "address", source], {
    encoding: "utf8",
  }).trim()
  if (!/^G[A-Z2-7]{55}$/.test(adminKey)) {
    throw new Error("Stellar CLI returned an invalid admin public key.")
  }
  if (Keypair.fromSecret(adminSecret).publicKey() !== adminKey) {
    throw new Error("PLATFORM_ADMIN_SECRET_KEY does not match the selected Stellar CLI identity.")
  }

  console.info("Admin identity verified:", adminKey)
  console.info("VK hash (SHA-256):", computedHash)
  console.info("IC points:", ic.length)
  if (validateOnly) return
  if (!verifierId) throw new Error("ZK_VERIFIER_ID is required to register the VK.")

  console.info("Verifier contract:", verifierId)
  execFileSync(
    "stellar",
    [
      "contract",
      "invoke",
      "--id",
      verifierId,
      "--source-account",
      source,
      "--rpc-url",
      rpcUrl,
      "--network-passphrase",
      networkPassphrase,
      "--",
      "register_vk_raw",
      "--caller",
      adminKey,
      "--vk_hash",
      computedHash,
      "--alpha",
      alpha,
      "--beta",
      beta,
      "--gamma",
      gamma,
      "--delta",
      delta,
      "--ic",
      JSON.stringify(ic),
    ],
    { stdio: "inherit" }
  )
}

main()
