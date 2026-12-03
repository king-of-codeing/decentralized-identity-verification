# Decentralized Identity Verification System

Secure digital identities on blockchain: **Solidity + React + MetaMask + Ethereum + IPFS**.
Version 2 — real on-chain transactions, separate User / Verifier dashboards, signed Verifiable Credentials.

## Features
- **Smart-contract verification** — register / update / verify / revoke, verifier-only actions, owner-managed verifier list, on-chain history, re-registration guard for verified identities, credential-hash anchoring (`anchorCredential`).
- **Secure IPFS storage** — profile metadata to IPFS via Pinata; recommended through the included server proxy (`server/ipfs-server.js`) so the Pinata JWT never reaches the browser bundle. Only the CID + hash go on-chain. Document numbers are SHA-256 hashed locally, never stored raw.
- **User Dashboard** — connect MetaMask, register (real tx in on-chain mode), profile + DID, issue a **wallet-signed Verifiable Credential**, download DID Document / VC, verify a VC signature.
- **Verifier Dashboard** — look up any identity by wallet, see its on-chain history, verify/revoke with real transactions (fails unless your wallet is an authorised verifier).
- **DID** — `did:ethr:<address>` with a W3C DID Document export.
- **Demo mode** — with no contract address set, registration is local-only and clearly labelled; verifier actions are disabled (no simulated verification).

## Run (demo)
```bash
cd frontend && npm install && npm run dev   # http://localhost:5173
```

## Run (on-chain, local Hardhat chain)
```bash
npm install && npx hardhat test              # 9 contract tests
npx hardhat node                             # terminal 1
npx hardhat run scripts/deploy.js --network localhost   # terminal 2
cd frontend && cp .env.example .env          # set VITE_CONTRACT_ADDRESS + VITE_CHAIN_ID=31337
npm install && npm run dev                   # MetaMask -> Hardhat local network
```

## IPFS (real Pinata)
```bash
PINATA_JWT=<your-key> node server/ipfs-server.js    # key stays server-side
# frontend .env: VITE_IPFS_PROXY_URL=http://localhost:8787
```

## Sepolia
Deploy with a Sepolia RPC URL + a **testnet-only** private key in the root `.env` (never commit it). No mainnet deployment is configured.

## Tests
- `npx hardhat test` — 9 smart-contract tests
- `node scripts/test-vc.mjs` — Verifiable Credential signing / tamper-evidence test
- `cd frontend && npm run build` — production build
