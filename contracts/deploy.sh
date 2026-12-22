#!/usr/bin/env bash
set -Eeuo pipefail

# Fresh Soroban testnet deployment. This script deliberately does not reuse
# old contract IDs or register a placeholder verification key.
# Run from the repository root: bash contracts/deploy.sh

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

fail() {
  printf '\n[VERIDAQ] ERROR: %s\n' "$*" >&2
  exit 1
}

RPC_URL="${STELLAR_RPC_URL:-https://soroban-testnet.stellar.org}"
NETWORK_PASSPHRASE="${STELLAR_NETWORK_PASSPHRASE:-Test SDF Network ; September 2015}"
SOURCE="${STELLAR_SOURCE:-veridaq-admin}"
VK_PATH="${VK_PATH:-circuits/build/verification_key.json}"
XLM_ASSET_ID="${XLM_ASSET_ID:-CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC}"
CONTRACTS_DIR="contracts/target/wasm32v1-none/release"

# Read only the base32 secret value from .env when it was not exported. Never
# print it. It is written back only to the user's private local .env file.
[[ -f .env ]] || fail "A private .env file is required. Run bash start.sh once, then set the real Stellar admin key in .env."

if [[ -z "${PLATFORM_ADMIN_SECRET_KEY:-}" && -f .env ]]; then
  PLATFORM_ADMIN_SECRET_KEY="$(sed -n 's/^PLATFORM_ADMIN_SECRET_KEY=//p' .env | tail -n 1)"
fi
[[ -n "${PLATFORM_ADMIN_SECRET_KEY:-}" ]] || fail "Set PLATFORM_ADMIN_SECRET_KEY in your private .env or shell environment."
[[ "$NETWORK_PASSPHRASE" == "Test SDF Network ; September 2015" ]] || fail "This script is restricted to Stellar testnet. Refusing a non-testnet deployment."
command -v stellar >/dev/null 2>&1 || fail "Install Stellar CLI v26.1.0 or newer."
command -v cargo >/dev/null 2>&1 || fail "Rust and Cargo are required."
command -v pnpm >/dev/null 2>&1 || fail "Install pnpm 9 or newer."
if command -v sha256sum >/dev/null 2>&1; then
  hash_file() { sha256sum "$1" | awk '{print $1}'; }
elif command -v shasum >/dev/null 2>&1; then
  hash_file() { shasum -a 256 "$1" | awk '{print $1}'; }
else
  fail "sha256sum or shasum is required to fingerprint the verification key."
fi
[[ -s "$VK_PATH" ]] || fail "Verification key not found at $VK_PATH. Run pnpm circuit:compile and pnpm circuit:setup first."

ADMIN_KEY="$(stellar keys address "$SOURCE" 2>/dev/null)" || fail "Stellar identity '$SOURCE' is not configured. Generate/import the identity and fund it with testnet XLM first."
VK_HASH="$(hash_file "$VK_PATH")"

printf '\n=== VERIDAQ fresh Stellar testnet deployment ===\n'
printf 'RPC:          %s\n' "$RPC_URL"
printf 'Network:      %s\n' "$NETWORK_PASSPHRASE"
printf 'Source alias: %s\n' "$SOURCE"
printf 'Admin public: %s\n' "$ADMIN_KEY"
printf 'VK hash:      %s\n\n' "$VK_HASH"

# Validate that the secret configured for the backend is the same identity
# that the Stellar CLI will use to sign deployment and invocation transactions.
PLATFORM_ADMIN_SECRET_KEY="$PLATFORM_ADMIN_SECRET_KEY" \
STELLAR_SOURCE="$SOURCE" \
VK_HASH="$VK_HASH" \
pnpm exec tsx tools/register-vk-raw.ts "$VK_PATH" --validate-only

printf '\nBuilding Soroban WASM contracts...\n'
cargo build --manifest-path contracts/Cargo.toml --target wasm32v1-none --release

deploy_contract() {
  local name="$1"
  local wasm="$2"
  [[ -s "$wasm" ]] || fail "$name WASM artifact is missing: $wasm"

  printf '\nDeploying %s...\n' "$name"
  local output
  if ! output="$(stellar contract deploy \
    --wasm "$wasm" \
    --rpc-url "$RPC_URL" \
    --network-passphrase "$NETWORK_PASSPHRASE" \
    --source-account "$SOURCE" 2>&1)"; then
    printf '%s\n' "$output" >&2
    fail "$name deployment failed."
  fi

  local contract_id
  contract_id="$(printf '%s\n' "$output" | grep -Eo 'C[A-Z2-7]{55}' | tail -n 1 || true)"
  if [[ -z "$contract_id" ]]; then
    printf '%s\n' "$output" >&2
    fail "Could not safely parse the $name contract ID from Stellar CLI output."
  fi
  printf '%s\n' "$contract_id"
}

invoke() {
  local contract_id="$1"
  shift
  stellar contract invoke \
    --id "$contract_id" \
    --source-account "$SOURCE" \
    --rpc-url "$RPC_URL" \
    --network-passphrase "$NETWORK_PASSPHRASE" \
    -- "$@"
}

INSTITUTION_REGISTRY_ID="$(deploy_contract "InstitutionRegistry" "$CONTRACTS_DIR/institution_registry.wasm")"
ZK_VERIFIER_ID="$(deploy_contract "Groth16Verifier" "$CONTRACTS_DIR/groth16_verifier.wasm")"
CREDENTIAL_REGISTRY_ID="$(deploy_contract "VeridaqCore" "$CONTRACTS_DIR/veridaq_core.wasm")"

printf '\nInitializing InstitutionRegistry...\n'
invoke "$INSTITUTION_REGISTRY_ID" initialize --admin "$ADMIN_KEY"

printf '\nInitializing Groth16Verifier...\n'
invoke "$ZK_VERIFIER_ID" initialize --admin "$ADMIN_KEY"

printf '\nRegistering the actual circuit verification key...\n'
PLATFORM_ADMIN_SECRET_KEY="$PLATFORM_ADMIN_SECRET_KEY" \
STELLAR_SOURCE="$SOURCE" \
STELLAR_RPC_URL="$RPC_URL" \
STELLAR_NETWORK_PASSPHRASE="$NETWORK_PASSPHRASE" \
ZK_VERIFIER_ID="$ZK_VERIFIER_ID" \
VK_HASH="$VK_HASH" \
pnpm exec tsx tools/register-vk-raw.ts "$VK_PATH"

printf '\nInitializing VeridaqCore...\n'
invoke "$CREDENTIAL_REGISTRY_ID" initialize \
  --admin "$ADMIN_KEY" \
  --institution_registry "$INSTITUTION_REGISTRY_ID" \
  --groth16_verifier "$ZK_VERIFIER_ID" \
  --verifier_vk_hash "$VK_HASH" \
  --xlm_asset "$XLM_ASSET_ID"

# Seed/demo employer uses a valid Stellar public key and is initialised for its
# own on-chain verification quota. New employers are initialised at registration.
DEMO_EMPLOYER_WALLET="GDTBSEHROHY6DBR4275ICUMCL46WYYV4BB5YARZMJM373MPLUYVJJORT"
printf '\nInitializing the seeded demo employer quota...\n'
invoke "$CREDENTIAL_REGISTRY_ID" init_employer --caller "$ADMIN_KEY" --emp "$DEMO_EMPLOYER_WALLET"

# Keep the local backend configuration in sync with this fresh deployment.
if [[ -f .env ]]; then
  set_env() {
    local key="$1" value="$2"
    if grep -q "^$key=" .env; then
      sed -i.bak "s|^$key=.*|$key=$value|" .env
      rm -f .env.bak
    else
      printf '%s=%s\n' "$key" "$value" >> .env
    fi
  }

  set_env STELLAR_RPC_URL "$RPC_URL"
  set_env STELLAR_NETWORK_PASSPHRASE "$NETWORK_PASSPHRASE"
  set_env INSTITUTION_REGISTRY_ID "$INSTITUTION_REGISTRY_ID"
  set_env CREDENTIAL_REGISTRY_ID "$CREDENTIAL_REGISTRY_ID"
  set_env REVOCATION_REGISTRY_ID "$CREDENTIAL_REGISTRY_ID"
  set_env ZK_VERIFIER_ID "$ZK_VERIFIER_ID"
  set_env VK_HASH "$VK_HASH"
  set_env XLM_ASSET_ID "$XLM_ASSET_ID"
  set_env PLATFORM_ADMIN_PUBLIC_KEY "$ADMIN_KEY"
  set_env PLATFORM_ADMIN_SECRET_KEY "$PLATFORM_ADMIN_SECRET_KEY"
  set_env USE_MOCK_BLOCKCHAIN "false"
  chmod 600 .env
fi

printf '\n=== Fresh deployment complete ===\n'
printf 'INSTITUTION_REGISTRY_ID=%s\n' "$INSTITUTION_REGISTRY_ID"
printf 'CREDENTIAL_REGISTRY_ID=%s\n' "$CREDENTIAL_REGISTRY_ID"
printf 'REVOCATION_REGISTRY_ID=%s\n' "$CREDENTIAL_REGISTRY_ID"
printf 'ZK_VERIFIER_ID=%s\n' "$ZK_VERIFIER_ID"
printf 'VK_HASH=%s\n' "$VK_HASH"
printf 'PLATFORM_ADMIN_PUBLIC_KEY=%s\n' "$ADMIN_KEY"
printf '\nThe private admin key was not printed. Keep it only in your private .env / secret manager.\n'
