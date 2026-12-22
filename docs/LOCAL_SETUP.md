# VERIDAQ local setup

This guide starts the complete local application stack with one command. The default quick-start mode uses the mock blockchain adapter, so it does not need a Stellar wallet, XLM, contract IDs, or a live Soroban RPC connection.

## Requirements

- Git
- Node.js 22 or newer
- pnpm 9 or newer (enable with `corepack enable`)
- Docker Engine with Docker Compose v2, or Docker Desktop
- OpenSSL
- At least 4 GB of free memory

## Start everything

From the repository root:

```bash
bash start.sh
```

On the first run, the script copies `.env.example` to `.env`, generates local JWT and encryption secrets, enables mock blockchain mode, installs workspace dependencies, starts PostgreSQL and Redis, generates the Prisma client, applies the local schema, seeds demo accounts, and starts the backend and frontend on your machine. It does not require circuit artifacts or a Stellar wallet for the default mock mode.

Open:

- Frontend: http://localhost:3000
- Backend health endpoint: http://localhost:4000/health
- API documentation: http://localhost:4000/docs

The seeded local demo accounts are:

| Portal      | Email                 | Password    |
| ----------- | --------------------- | ----------- |
| Institution | futminna@veridaq.xyz  | Inst@2026!  |
| Employer    | firstbank@veridaq.xyz | Emp@2026!   |
| Admin       | admin@veridaq.xyz     | Admin@2026! |

These credentials are for local development only. Do not reuse them in a public deployment.

## Stop and reset

Stop containers while preserving the local PostgreSQL and Redis volumes:

```bash
docker compose down
```

Start again:

```bash
bash start.sh
```

To delete local database and cache data as well as stop the containers:

```bash
docker compose down -v
```

The `-v` command permanently deletes the local Docker volumes. Do not use it if you need to keep local data.

## Use the real Stellar testnet

The one-command local setup intentionally enables mock blockchain mode. It does not submit transactions and must not be used to claim that on-chain verification has been exercised.

For real testnet transactions:

1. Back up your local `.env` and set `USE_MOCK_BLOCKCHAIN=false`.
2. Create or select a dedicated Stellar testnet admin identity. Never paste a secret key into source control, an issue, a PR, or a chat.
3. Fund the identity using the Stellar testnet Friendbot.
4. Build the Soroban contracts using the target and toolchain required by the repository CI.
5. Review the deployment script and its initialization parameters before deploying. In particular, register the actual Groth16 verification key generated from the circuit; a placeholder/mock key is not a production verification key.
6. Deploy the contracts and configure `INSTITUTION_REGISTRY_ID`, `CREDENTIAL_REGISTRY_ID`, `REVOCATION_REGISTRY_ID`, `ZK_VERIFIER_ID`, `VK_HASH`, `PLATFORM_ADMIN_PUBLIC_KEY`, and `PLATFORM_ADMIN_SECRET_KEY` in your private `.env`.
7. Confirm the deployed contract IDs and verification-key hash on Stellar testnet before enabling real verification flows.

Contract deployment is a separate, signed, on-chain operation. The local startup script will never deploy or redeploy contracts automatically.

For a hosted backend, the root `Dockerfile` applies production Prisma migrations and can bootstrap the first administrator from the private `BOOTSTRAP_ADMIN_EMAIL` and `BOOTSTRAP_ADMIN_PASSWORD` variables (password must be at least 16 characters). It never seeds the public demo accounts. Remove those bootstrap variables after the first administrator has been created. Do not run `pnpm db:seed` in production; the seed script refuses to run in production unless explicitly overridden for an isolated demo environment.

The backend acts as a platform relayer: it creates a valid Stellar public identity for each employer, registers that identity on Soroban, and signs verification transactions with the platform admin key. Verification records remain attributed to the employer identity; the platform relayer pays any on-chain XLM fee.

## Redeploy the Soroban testnet contracts

The contract deployment script always creates a fresh set of contracts. It does not reuse old IDs and it registers the real Groth16 verification key from `circuits/build/verification_key.json`; it will not register a zero-point placeholder key.

Before running it:

1. Start the local setup once so that a private `.env` exists: `bash start.sh`.
2. Create or import a dedicated Stellar testnet identity in the Stellar CLI key store using the alias `veridaq-admin` (or set `STELLAR_SOURCE` to your alias).
3. Fund that identity with testnet XLM through Friendbot.
4. Put the matching secret key in `PLATFORM_ADMIN_SECRET_KEY` in your private `.env`. The secret must correspond to the CLI identity alias. The script checks this before deploying.
5. Install the Stellar CLI, Rust toolchain with `wasm32v1-none`, and pnpm dependencies.

Then run from the repository root:

```bash
bash contracts/deploy.sh
```

The script is restricted to the Stellar testnet passphrase, builds the three Soroban contracts, deploys and initializes them, registers the real verification key, and updates the contract IDs, VK hash, public key, and real-chain setting in your private `.env`. It never prints the private key.

**Important:** each run creates new contract IDs and can leave previous testnet deployments unused. Run it once per intended deployment, then verify the printed IDs and the updated `.env` before restarting the backend. Do not run it against mainnet.

## Run checks

Install dependencies and generate Prisma's client. With the local database and Redis running, apply the schema and seed the test accounts:

```bash
pnpm install --frozen-lockfile
pnpm db:generate
pnpm db:push
pnpm db:seed
```

Run the repository checks:

```bash
pnpm lint
pnpm typecheck
pnpm test:backend
pnpm test:contracts
pnpm build:backend
pnpm build:frontend
```

Backend tests that require PostgreSQL need a test database and the configured `DATABASE_URL`. Contract tests require the Rust toolchain and the `wasm32v1-none` target for the WASM build.

## Troubleshooting

- **Docker is not running:** start Docker Desktop or the Docker daemon, then rerun `bash start.sh`.
- **A port is already in use:** stop the process using port 3000, 4000, 5432, or 6379, then rerun the script.
- **A container does not become healthy:** inspect `docker compose ps` and `docker compose logs --tail=150 backend postgres redis frontend`.
- **Circuit artifacts are missing:** run `pnpm circuit:compile` and `pnpm circuit:setup`. The setup downloads a large Powers of Tau file and can take time.
- **You already have a configured `.env`:** the script preserves it. It does not silently replace existing secrets or switch an existing configuration to mock mode.
