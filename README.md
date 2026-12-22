<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="frontend/public/logo-white.png">
    <source media="(prefers-color-scheme: light)" srcset="frontend/public/logo-black.png">
    <img alt="VERIDAQ" src="frontend/public/logo-black.png" width="180" style="max-width: 100%;">
  </picture>

  <h1 align="center" style="margin-top: 16px; margin-bottom: 4px; font-size: 2.5em; font-weight: 700; letter-spacing: -0.02em;">VERIDAQ</h1>

  <p align="center" style="font-size: 1.15em; color: #586069; max-width: 600px; margin: 8px auto 20px;">
    Privacy-Preserving Academic Credential Verification on Stellar Soroban
  </p>

  <p align="center">
    <a href="https://github.com/official-veridaq/veridaqHQ/blob/main/LICENSE">
      <img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="License">
    </a>
    <a href="https://www.typescriptlang.org/">
      <img src="https://img.shields.io/badge/language-TypeScript-blue" alt="TypeScript">
    </a>
    <a href="https://nextjs.org/">
      <img src="https://img.shields.io/badge/frontend-Next.js%2015-black" alt="Next.js 15">
    </a>
    <a href="https://fastify.dev/">
      <img src="https://img.shields.io/badge/backend-Fastify%205-ffffff" alt="Fastify 5">
    </a>
    <a href="https://soroban.stellar.org/">
      <img src="https://img.shields.io/badge/blockchain-Soroban-9cf" alt="Soroban">
    </a>
    <a href="https://docs.circom.io/">
      <img src="https://img.shields.io/badge/zkp-Circom%202-ff69b4" alt="Circom 2">
    </a>
  </p>

  <br>

  <p align="center" style="font-size: 1.05em; max-width: 720px; margin: 0 auto; line-height: 1.6;">
    <strong>VERIDAQ</strong> enables academic institutions to issue verifiable credentials and<br>
    employers to verify them — all without exposing any student personal data.<br>
    Built on <strong>Stellar Soroban</strong> with <strong>Groth16 Zero-Knowledge Proofs</strong>.
  </p>
</div>

<br>

---

## Table of Contents

- [Overview](#overview)
- [Architecture](#architecture)
- [How It Works](#how-it-works)
- [Repository Layout](#repository-layout)
- [Tech Stack](#tech-stack)
- [Getting Started](#getting-started)
  - [Prerequisites](#prerequisites)
  - [Environment Setup](#environment-setup)
  - [Database Setup](#database-setup)
  - [Smart Contract Setup](#smart-contract-setup)
  - [Circuit Setup](#circuit-setup)
- [Running the Application](#running-the-application)
  - [Start the Backend](#start-the-backend)
  - [Start the Frontend](#start-the-frontend)
  - [Default Login Credentials](#default-login-credentials)
- [Testing](#testing)
- [Deployment](#deployment)
- [License](#license)

---

## Overview

VERIDAQ solves a fundamental problem in credential verification: how can an employer verify an applicant's academic claims without the applicant surrendering their personal data and without the institution manually responding to every verification request?

The answer is Zero-Knowledge Proofs for supported academic claims. Institutions register cryptographic commitments on the Stellar blockchain. When an employer requests an automated claim, the system generates a Groth16 proof for supported criteria (graduation-year validity, degree classification, or a CGPA threshold) without revealing the underlying data. The proof is verified against the stored commitment. Course-completion claims are handled separately through an explicit institution review and are not represented as automated ZK proofs.

---

## Architecture

The platform consists of four main components:

**Smart Contract (Soroban)**
A Groth16 verifier contract deployed on Stellar Soroban testnet. It stores verification keys and verifies Groth16 proofs with four public signals: commitment, nullifier, claim type, and threshold. The contract is written in Rust using the Soroban SDK.

**Zero-Knowledge Circuit (Circom)**
A Circom 2 circuit for five automated claim predicates: valid graduation year, minimum degree classification, first-class classification, and CGPA threshold checks. Course completion is a sixth platform claim code, but it is institution-reviewed manually. The circuit's private course marker is not bound to a requested course name, so course claims are excluded from automated ZK verification. The circuit uses Poseidon hashing and produces Groth16 proofs via SnarkJS.

**Backend (Fastify)**
A Node.js API built with Fastify 5 that orchestrates the entire verification flow. It handles institution and employer management, batch credential uploads, proof generation, on-chain verification, and billing. Uses Prisma ORM with PostgreSQL and BullMQ for background job processing.

**Frontend (Next.js)**
Three separate portals for institutions, employers, and platform administrators. Built with Next.js 15 App Router, Tailwind CSS, and shadcn/ui. Features include batch upload for institutions, one-click verification for employers, and platform management for admins.

---

## How It Works

### Credential Issuance

1. Institution admin uploads an XLSX file containing student credentials (name, matriculation number, CGPA, degree class, graduation year, course of study)
2. Backend processes each row through a BullMQ worker
3. Each credential is encrypted with AES-256-GCM using the institution's secret key
4. A Poseidon hash commitment (matricHash, secret, nullifier) is computed and stored on Stellar
5. The encrypted credential is stored in PostgreSQL
6. The plaintext data is immediately discarded from memory

### Credential Verification

1. Employer submits a verification request (institution, matriculation number, claim type, threshold value, and a course name for manual course-completion review)
2. Backend looks up the credential by matriculation number
3. Checks that the credential is active and has not been revoked on-chain
4. For supported automated claims (codes 1–5), generates a Groth16 proof via SnarkJS and submits it to the Soroban verifier contract
5. For course-completion claims (code 6), queues the named course for explicit institution review; the resulting attestation is not labelled as a ZK proof
6. Stores the decision and exposes a safe verification history to the employer
7. Provides a report that distinguishes cryptographic verification from manual institutional attestation

---

## Repository Layout

```
veridaqHQ/
  contracts/            Soroban Rust contracts
  circuits/             Circom 2 circuit and proving artifacts (generated)
  backend/              Fastify API, Prisma schema and workers
  frontend/             Next.js App Router and portals
  extension/            Browser extension
  docs/                 Setup and deployment guides
  docker-compose.yml    PostgreSQL and Redis
  start.sh              One-command local development launcher
  package.json          pnpm workspace
```

---

## Tech Stack

| Layer                | Technology              |
| -------------------- | ----------------------- |
| Blockchain           | Stellar Soroban Testnet |
| Smart Contract       | Rust, Soroban SDK       |
| Zero-Knowledge Proof | Circom 2, SnarkJS       |
| Commitment Hash      | Poseidon (circomlib)    |
| Backend              | Fastify 5, TypeScript   |
| ORM                  | Prisma 6                |
| Database             | PostgreSQL 16           |
| Queue                | Redis, BullMQ           |
| Blockchain Client    | @stellar/stellar-sdk    |
| Frontend             | Next.js 15, React 19    |
| Styling              | Tailwind CSS, shadcn/ui |
| Package Manager      | pnpm                    |
| Infrastructure       | Docker Compose          |

---

## Getting Started

For a one-command local setup, see [docs/LOCAL_SETUP.md](docs/LOCAL_SETUP.md) and run `bash start.sh` from the repository root. The script starts the full Docker Compose stack in local mock-blockchain mode; it does not deploy Soroban contracts.

### Prerequisites

| Tool           | Version       | Purpose                              |
| -------------- | ------------- | ------------------------------------ |
| Node.js        | 22+           | Runtime                              |
| pnpm           | 9+            | Package manager                      |
| Docker Desktop | Latest        | PostgreSQL 16 + Redis 7              |
| Rust + wasm32  | Latest stable | Soroban contract compilation         |
| stellar CLI    | Latest        | Contract deployment & invocation     |
| Circom 2       | 2.0.8+        | ZKP circuit compilation (optimistic) |
| Freighter      | Latest        | Stellar wallet browser extension     |

### Quick Start (One Command)

Requirements: Node.js 22+, pnpm 9+, Docker with Compose v2, and OpenSSL.

```bash
git clone https://github.com/trinnode/veridaqHQ.git
cd veridaqHQ
bash start.sh
```

On first run, `start.sh` creates a private local `.env`, generates development secrets, enables mock blockchain mode, installs dependencies, starts PostgreSQL and Redis, generates Prisma, applies the schema, seeds demo accounts, and launches both applications. It does not require circuit artifacts, a Stellar wallet, or testnet XLM. See [the full local setup guide](docs/LOCAL_SETUP.md) for troubleshooting and real testnet setup.

### Real Stellar Testnet Setup

The default `bash start.sh` flow is intentionally local and uses mock blockchain mode. It does not deploy contracts or submit Stellar transactions.

For a real Stellar testnet deployment, use the maintained [local setup and contract redeployment guide](docs/LOCAL_SETUP.md). It explains how to generate a private admin identity, compile the circuits, deploy all three Soroban contracts, register the real Groth16 verification key, and configure the new contract IDs. Do not reuse old contract IDs or placeholder verification-key hashes.

## Trust and Verification Model

- Institutions must be approved before they can issue credentials or review claims.
- Credential payloads are encrypted off-chain. Commitments, nullifiers, verification outcomes, and revocation state are anchored through Stellar Soroban.
- Supported automated claims use Groth16 proofs; employers receive the claim result rather than the underlying academic record.
- Course-specific completion is routed to the issuing institution for manual review. It is recorded as an institution attestation, not misrepresented as a zero-knowledge proof.
- On-chain writes use a platform relayer. Each employer receives a dedicated Stellar public identity; the platform admin signs the Soroban transaction and pays any network fee. This is a permissioned relayer model, not a self-custody wallet flow.
- Paid credit top-ups and fiat/crypto settlement are disabled in this build until server-side settlement verification is implemented. Free verification credits are enforced by the backend.

## Running the Application

### Start the Backend

```bash
pnpm dev:backend
```

The backend starts on port 4000 by default.  
Swagger UI (all routes documented): http://localhost:4000/docs

### Start the Frontend

```bash
pnpm dev:frontend
```

The frontend starts on port 3000. Three portals available:

| Portal      | URL                                     |
| ----------- | --------------------------------------- |
| Institution | http://localhost:3000/institution/login |
| Employer    | http://localhost:3000/employer/login    |
| Admin       | http://localhost:3000/admin/login       |

### Default Login Credentials

| Portal      | Email                 | Password    |
| ----------- | --------------------- | ----------- |
| Institution | futminna@veridaq.xyz  | Inst@2026!  |
| Employer    | firstbank@veridaq.xyz | Emp@2026!   |
| Admin       | admin@veridaq.xyz     | Admin@2026! |

### Testing the Batch Upload Flow (Real On-Chain)

1. Login as **institution** (`futminna@veridaq.xyz` / `Inst@2026!`)
2. Go to **Batches** → **Upload**
3. Download the template, fill in student rows, upload
4. The worker processes the file and calls `register_batch` on Soroban
5. Status changes to **CONFIRMED** with a real testnet transaction hash
6. View the tx on https://stellar.expert/explorer/testnet/tx/{txHash}

### Testing the Verification Flow

1. Login as **employer** (`firstbank@veridaq.xyz` / `Emp@2026!`)
2. Go to **Verify** — submit institution, matric number, claim type, threshold
3. Automated claims generate a Groth16 proof and submit a state-changing verification transaction to Soroban
4. Course-specific claims are sent to the institution for manual review and are not labelled as zero-knowledge proofs
5. The result identifies the verification method; download the PDF report for its audit record

### Payment availability

Paid credit packs, institution upgrades, deposits, and Crossmint settlement are currently disabled. Free verification credits are enforced by the backend. Client-supplied transaction hashes or payment-session IDs cannot grant credits.

---

## Testing

```bash
pnpm lint           # ESLint — checks all TypeScript/TSX files
pnpm typecheck      # TypeScript checks — both backend + frontend tsconfig
pnpm test:backend   # Backend Vitest suite
pnpm test:contracts # Rust Soroban contract tests
pnpm build:backend  # Production backend build (tsc)
pnpm build:frontend # Production frontend build (next build)
```

---

## Deployment

Deployment is deliberately separate from local startup. For a fresh Stellar testnet deployment, follow [the contract redeployment guide](docs/LOCAL_SETUP.md#redeploy-the-soroban-testnet-contracts), which deploys the three contracts, registers the actual Groth16 verification-key hash, and updates the local contract addresses. Never use a placeholder verification key or commit secrets.

For the hosted application, configure the backend, PostgreSQL, Redis, and frontend with production secrets and the newly deployed contract IDs. Run database migrations before routing production traffic.

---

---

## Troubleshooting

### "Port 4000 already in use"

```bash
fuser -k 4000/tcp
pnpm dev:backend
```

### Backend crashes with "ENOENT: no such file or directory"

The backend resolves paths relative to the source file location. If you moved files or are running from a different directory, ensure these exist:

- `backend/src/assets/fonts/Orbitron-Variable.ttf`
- `frontend/public/logo-white.png`
- `frontend/public/logo-black.png`
- PDFKit's built-in Times-Roman font is used; no system Cambria font is required.

### Soroban verification fails

1. Confirm the deployed contract IDs and verification-key hash match the backend environment.
2. Confirm `PLATFORM_ADMIN_SECRET_KEY` and `PLATFORM_ADMIN_PUBLIC_KEY` belong to the same funded testnet account.
3. Confirm the employer's generated Stellar address has been initialised on the Soroban core contract.
4. Check the backend logs for the transaction simulation or submission error.
5. Follow the contract redeployment guide rather than invoking old contract IDs manually.

### "Batch validation fails — GraduationYear error"

The XLSX template expects 6 columns in this order:

1. MatricNumber
2. StudentName
3. CGPA
4. Classification
5. CourseName
6. GraduationYear

Download the template from the institution Batches page for the correct format.

### Docker not working / Docker Hub unreachable

Docker is only needed for PostgreSQL and Redis. If Docker is unavailable:

```bash
# Use local Postgres + Redis instead
# Install postgresql and redis-server on your system, then:
createdb veridaq
redis-server &

# Update .env:
# DATABASE_URL=postgresql://localhost:5432/veridaq
# REDIS_URL=redis://localhost:6379
```

The backend and frontend run natively with `pnpm dev:backend` / `pnpm dev:frontend`.

---

## License

MIT
