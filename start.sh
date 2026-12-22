#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

log() { printf '\n[VERIDAQ] %s\n' "$*"; }
fail() { printf '\n[VERIDAQ] ERROR: %s\n' "$*" >&2; exit 1; }

command -v node >/dev/null 2>&1 || fail "Node.js 22 or newer is required."
command -v pnpm >/dev/null 2>&1 || fail "pnpm 9 or newer is required. Enable it with: corepack enable"
command -v docker >/dev/null 2>&1 || fail "Docker is required for PostgreSQL and Redis. Start Docker Desktop / Docker Engine and rerun."
docker compose version >/dev/null 2>&1 || fail "Docker Compose v2 is required."
command -v openssl >/dev/null 2>&1 || fail "OpenSSL is required to generate local development secrets."

NODE_MAJOR="$(node -p 'Number(process.versions.node.split(".")[0])')"
PNPM_MAJOR="$(pnpm --version | cut -d. -f1)"
(( NODE_MAJOR >= 22 )) || fail "Node.js 22+ is required; detected $(node --version)."
(( PNPM_MAJOR >= 9 )) || fail "pnpm 9+ is required; detected $(pnpm --version)."

if [[ ! -f .env ]]; then
  [[ -f .env.example ]] || fail ".env.example is missing."
  cp .env.example .env
  chmod 600 .env

  set_env() {
    local key="$1" value="$2"
    if grep -q "^\${key}=" .env; then
      sed -i.bak "s|^\${key}=.*|\${key}=\${value}|" .env
      rm -f .env.bak
    else
      printf '%s=%s\n' "$key" "$value" >> .env
    fi
  }

  log "Creating private local development secrets in .env"
  set_env JWT_SECRET "$(openssl rand -base64 64 | tr -d '\n')"
  set_env REFRESH_SECRET "$(openssl rand -base64 64 | tr -d '\n')"
  set_env ENCRYPTION_KEY "$(openssl rand -hex 32)"
  set_env USE_MOCK_BLOCKCHAIN "true"
  log "Local mock blockchain mode is enabled. No Stellar wallet, XLM or circuit setup is required."
else
  chmod 600 .env
  log "Using the existing .env without overwriting secrets or deployment settings."
fi

# Export the root environment for Prisma CLI, workspace scripts, and Next.js.
set -a
# shellcheck disable=SC1091
source .env
set +a

log "Installing workspace dependencies."
pnpm install --frozen-lockfile

log "Starting PostgreSQL and Redis."
docker compose up -d --wait --wait-timeout 180 postgres redis || {
  docker compose ps || true
  docker compose logs --tail=80 postgres redis || true
  fail "PostgreSQL or Redis did not become healthy."
}

log "Generating Prisma client."
pnpm db:generate

log "Applying the local development database schema."
pnpm db:push

log "Seeding demo accounts and sample data."
pnpm db:seed

log "Starting the VERIDAQ backend and frontend."
printf '\nFrontend:  http://localhost:3000\n'
printf 'Backend:   http://localhost:4000\n'
printf 'API docs:  http://localhost:4000/docs\n'
printf '\nDemo accounts (local development only):\n'
printf 'Institution: futminna@veridaq.xyz / Inst@2026!\n'
printf 'Employer:    firstbank@veridaq.xyz / Emp@2026!\n'
printf 'Admin:       admin@veridaq.xyz / Admin@2026!\n'
printf '\nStop the app with Ctrl+C. Stop infrastructure with: docker compose down\n'
printf 'Delete local database data with: docker compose down -v\n'
printf '\nThis quick start uses the configured blockchain mode. A fresh .env uses mock mode and does not submit Stellar transactions.\n\n'

exec pnpm dev
