# Decentralized Identity Verification System

> **A self-sovereign identity platform on Ethereum.** Your identity is encrypted in your own browser, stored on IPFS, and anchored to a smart contract — no central database ever sees your personal data. Authorised verifiers verify you on-chain and issue Verifiable Credentials that anyone can check for real trust: signature validity *and* on-chain status, reported separately and honestly.

Solidity · React · Vite · ethers.js · MetaMask · IPFS / Pinata · Hardhat

**🌐 Live app:** https://decentralized-identity-verification-eight.vercel.app
**⛓️ Contract (Sepolia):** `0xdABfd130817a9cC0c39147136dC9BD54Dcd4059D` — [view on Etherscan](https://sepolia.etherscan.io/address/0xdABfd130817a9cC0c39147136dC9BD54Dcd4059D)
**📦 IPFS proxy:** https://decentralized-identity-ipfs-proxy.onrender.com

---

## Demo

https://github.com/user-attachments/assets/152b2315-e8ad-454b-90c2-e5202776979e

Full walkthrough (2m 24s): landing → connect wallet → generate encryption key → create identity (encrypt → IPFS → on-chain registration) → verifier lookup → on-chain verification → credential issuance → trust checks (Trusted / Revoked) → identity revocation.

> The video is also in this repo at [`demo/demo-tour.mp4`](demo/demo-tour.mp4). It was recorded with Playwright driving a real browser session — every transaction shown is a real Sepolia transaction; the demo identity goes Pending → Verified → credential issued → Revoked on-chain during the recording.

---

## The Problem

Digital identity today is broken in specific, structural ways:

| Problem | Impact |
|---|---|
| Centralised identity databases | One breach exposes millions of complete identity profiles at once |
| Plaintext document storage | KYC documents sit readable on company servers, copied and resold |
| Opaque verification | A "verified" badge tells you nothing about who verified, when, or whether it was revoked |
| Credential checks that can't detect revocation | A screenshot or PDF stays "valid" forever, even after the issuer revokes it |
| Platform lock-in | Your identity lives inside one company's account system and dies with it |
| Secret keys in frontends | "Decentralised" apps routinely ship API keys in the browser bundle, extractable by anyone |

## Our Solution

This system splits identity into three layers, each doing only what it's good at:

```
┌──────────────────────────────────────────────────────────────────┐
│  Browser (React + MetaMask)                                      │
│                                                                  │
│  ① Generate AES-256-GCM key — never leaves the page              │
│  ② Encrypt identity JSON locally (document number hashed first)  │
│  ③ Sign a timestamped message → authorises ONE IPFS upload       │
└────────────────────────────┬─────────────────────────────────────┘
                             │ ciphertext only
              ┌──────────────▼──────────────┐
              │  IPFS Proxy (Node + Pinata) │  verifies wallet signature,
              │  server/ipfs-server.js      │  rate-limits, pins ciphertext.
              │                             │  Pinata JWT exists ONLY here.
              └──────────────┬──────────────┘
                             │ returns CID
              ┌──────────────▼──────────────┐
              │  Ethereum (Sepolia)         │
              │  IdentityVerification.sol   │
              │                             │
              │  registerIdentity(cid)      │  None → Pending
              │  verifyIdentity(subject)    │  Pending → Verified (verifier-only)
              │  issueCredential(hash)      │  recorded on-chain
              │  revokeIdentity / revokeCredential │  → Revoked (final)
              └─────────────────────────────┘
```

Key design principles:

- **The chain stores proof, not people.** Only a CID, status, timestamps, and history events go on-chain. Personal data exists solely as ciphertext on IPFS, decryptable only with the user's own key.
- **No secrets in the frontend — by construction.** Browser→proxy authentication is a wallet signature over a short-lived timestamp, not a token. A static key in a `VITE_` variable is embedded in the public bundle (verified empirically in an earlier build), so that design was removed entirely.
- **Trust is checked, not claimed.** A credential is *trusted* only when its signature is valid **and** the contract says it is Active **and** the on-chain issuer/subject match the credential. Revoked and never-issued credentials fail, and the UI says exactly why.

---

## Architecture

### Smart contract — `contracts/IdentityVerification.sol` (Solidity 0.8.20)

A strict state machine — no transition can be skipped or reversed:

```
        registerIdentity          verifyIdentity          revokeIdentity
  None ───────────────────► Pending ──────────────► Verified ─────────────► Revoked
                              │                                            (final)
                              └────────── revokeIdentity ────────────────► Revoked
```

- `verifyIdentity` works **only** from Pending; `revokeIdentity` requires an existing identity; re-registration of a Verified identity is blocked.
- Only authorised verifiers can verify, revoke, or issue credentials. The contract owner is a verifier by default and manages the verifier list (`addVerifier` / `removeVerifier`).
- Credentials are anchored by hash: `issueCredential` (subject must be Verified), `revokeCredential`, and `credentialStatus` → `Unknown / Active / Revoked`.
- Every action appends to a per-user on-chain history, readable in pages via `getHistoryPaginated`.
- `didOf(address)` returns a chain-aware `did:ethr` identifier (Sepolia: `did:ethr:0xaa36a7:0x…`).

### Frontend — React + Vite (`frontend/src/`)

```
frontend/src/
├── App.jsx                        # Shell, wallet connection, network guard, status
├── components/
│   ├── UserDashboard.jsx          # Create identity, profile, history, credential check
│   ├── VerifierDashboard.jsx      # Lookup, verify / revoke, issue credentials
│   ├── TrustVerdict.jsx           # Shared verdict card (Trusted / Revoked / Unknown)
│   └── ui.jsx                     # Copy buttons, address truncation, status pills, progress
└── lib/
    ├── contract.js                # Contract instance + ABI wiring
    ├── crypto.js                  # AES-256-GCM, key backup (plain + password-protected)
    ├── ipfs.js                    # Proxy upload (wallet-signed) + fetch
    ├── vc.js                      # Verifiable Credential create / sign / verify / trust
    └── did.js                     # did:ethr construction + local DID Document resolver
```

Design system: editorial, infrastructure-grade UI — deep ink surfaces, Space Grotesk headings, IBM Plex Sans body, IBM Plex Mono for addresses/CIDs/hashes, and exactly one accent (signal lime `#A3E635`) reserved for the primary action and key states. No gradients, no glow. Self-hosted fonts; `prefers-reduced-motion` respected throughout.

### IPFS proxy — `server/ipfs-server.js` (Node, zero frameworks)

The only component that holds the Pinata JWT. It accepts **encrypted envelopes only**, authenticates uploads by wallet signature, and enforces per-IP and per-wallet rate limits plus a daily pin quota. Deployed on Render (free tier); the frontend is deployed on Vercel.

---

## Core Flows — In Depth

### 1. Encryption & key management (`lib/crypto.js`)

- A random 256-bit **AES-256-GCM** key is generated in the browser (WebCrypto) and exists **only in page memory** — never in local/session storage, never sent anywhere.
- Each upload encrypts with a fresh nonce. The document number is **SHA-256 hashed locally** before encryption and is never stored raw anywhere.
- Two backup formats, both restoring the same key:
  - **Plain key file** (download at generation time)
  - **Password-protected backup** — PBKDF2-HMAC-SHA256, 250,000 iterations, AES-256-GCM wrapping
- Lose every backup and the encrypted metadata is unrecoverable — by design. On-chain status and history are unaffected.

### 2. Registration

1. User fills the form → payload encrypted → envelope `{ v, alg, nonce, ciphertext }` (base64).
2. The wallet signs `decentralized-identity-ipfs-pin:<unix-ms>` (EIP-191 `personal_sign`).
3. The proxy recovers the signer, rejects signatures older than 5 minutes, rate-limits per wallet, pins the ciphertext to Pinata, and returns a CID.
4. The browser calls `registerIdentity(cid)` — a real transaction. Status: **Pending**.

On revisit, the profile restores automatically: contract → CID → fetch envelope → decrypt with the imported key.

### 3. Verification & revocation

A verifier looks any wallet up, sees its status, DID, CID, and paginated history, then verifies (Pending → Verified) or revokes with a reason. Revocation is a two-step confirm, is final, and its result is shown as a destructive (red) outcome — never dressed up as a success in green.

### 4. Verifiable Credentials & trust (`lib/vc.js`)

- A verifier creates a W3C-shaped credential, signs it (EIP-191 over canonical JSON), and anchors its hash on-chain via `issueCredential`.
- Checking a credential runs **two separate checks**, and the UI never merges them:
  - **Signature validity** — does the signature verify against the issuer?
  - **Complete trust** — signature valid **and** `credentialStatus == Active` **and** on-chain issuer == credential issuer **and** on-chain subject == credential subject.
- Self-issued credentials are rejected. Revoked → "Not trusted: credential was revoked". Never issued → "Not trusted: never recorded on-chain".

### 5. DIDs

`did:ethr` identifiers are network-correct (mainnet short form, other chains prefixed with the hex chain ID). The app exports a DID Document and includes a **local** resolver — see Limitations.

---

## Smart Contract Reference

| Function | Who | What it does |
|---|---|---|
| `registerIdentity(cid)` | anyone | Create identity (None → Pending) with an IPFS CID |
| `updateIdentity(cid)` | owner of identity | Replace the CID (re-registration rules apply) |
| `verifyIdentity(subject)` | verifier | Pending → Verified |
| `revokeIdentity(subject, reason)` | verifier | → Revoked (final) |
| `addVerifier` / `removeVerifier` | contract owner | Manage the verifier list |
| `issueCredential(subject, hash)` | verifier | Anchor a credential (subject must be Verified) |
| `revokeCredential(hash)` | verifier | Revoke an anchored credential |
| `credentialStatus(hash)` | anyone | `Unknown` / `Active` / `Revoked` |
| `getIdentity(subject)` | anyone | Status, CID, timestamps |
| `getHistoryPaginated(subject, offset, limit)` | anyone | On-chain history, paged |
| `didOf(subject)` | anyone | Chain-aware `did:ethr` string |

## IPFS Proxy API

Base URL (live): `https://decentralized-identity-ipfs-proxy.onrender.com`

| Method | Endpoint | Description |
|---|---|---|
| GET | `/health` | `{ ok, pinataConfigured, localStoreMode, walletAuth }` |
| POST | `/pin` | Pin an encrypted envelope → `{ cid }`. Requires wallet-signature headers (or `x-api-key` for server-to-server callers when configured) |
| GET | `/fetch/:cid` | Fetch a pinned envelope by CID |

`POST /pin` wallet-auth headers:

```
x-wallet-address:    0x…
x-wallet-signature:  signature of "decentralized-identity-ipfs-pin:<unix-ms>"
x-wallet-timestamp:  <unix-ms>   (must be < 5 minutes old)
```

Limits: 256 KB max body, encrypted-envelope shape validation, per-IP rate limit, per-wallet pin limit, daily pin quota (429 + `Retry-After` when exceeded).

---

## Deployment

| Piece | Where | Address / URL |
|---|---|---|
| Frontend | Vercel (production) | https://decentralized-identity-verification-eight.vercel.app |
| Contract | Sepolia (chain `11155111`) | `0xdABfd130817a9cC0c39147136dC9BD54Dcd4059D` |
| IPFS proxy | Render (free tier — sleeps when idle, ~30–60s cold start) | https://decentralized-identity-ipfs-proxy.onrender.com |
| IPFS pinning | Pinata (server-side JWT only) | — |

Frontend env (public, no secrets): `VITE_CONTRACT_ADDRESS`, `VITE_CHAIN_ID=11155111`, `VITE_IPFS_PROXY_URL`.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Smart contract | Solidity 0.8.20, Hardhat |
| Frontend | React, Vite, ethers.js v6 |
| Wallet | MetaMask (EIP-191 signatures, transaction signing) |
| Encryption | WebCrypto AES-256-GCM, PBKDF2-HMAC-SHA256 (250k iterations) |
| Storage | IPFS via Pinata (ciphertext only) |
| Proxy | Node.js (no framework), wallet-signature auth, rate limiting |
| Identity | `did:ethr`, W3C-shaped Verifiable Credentials (EIP-191 proof) |
| Hosting | Vercel (frontend), Render (proxy) |
| Testing | Hardhat, Node test scripts, Playwright (demo + UI review) |

---

## Tests

All suites run against the real code; external integrations were tested against the real services (Pinata, Sepolia, Render, Vercel).

| Suite | Command | Coverage |
|---|---|---|
| Contract | `npx hardhat test` | 15 tests — state machine, unauthorised verify/revoke/issue, CID validation, pagination, credential lifecycle, chain-aware DID |
| Credential trust | `npx hardhat run scripts/test-vc-trust.js` | 6 scenarios — Active = trusted; Unknown, Revoked, issuer mismatch, subject mismatch = not trusted |
| Crypto + IPFS | `node scripts/test-crypto-ipfs.mjs` | 12 checks — encryption, no-plaintext envelope, proxy round-trip, tamper + wrong-key failure |
| Key backup + proxy auth | `node scripts/test-key-backup.mjs` | 7 checks — password backup (wrong password rejected), API-key auth, rate limiting |
| VC + DID | `node scripts/test-vc.mjs` | 10 checks — issuance, self-issuance refusal, tampering, expiry, DID formats |
| Proxy CORS | `node scripts/test-proxy-cors.mjs` | 8 checks — preflight, allowed/denied origins |
| Proxy wallet auth | `node scripts/test-proxy-wallet-auth.mjs` | 8 checks — 401 without headers, valid signature → 200, stale timestamp → 401, mismatch → 401 |
| Sepolia end-to-end | `node scripts/test-sepolia-e2e.js` | Full lifecycle against the deployed contract + real Pinata |
| Production build | `cd frontend && npm run build` | Must succeed; bundle scanned for secrets |

---

## Setup & Running

**Prerequisites:** Node.js 18+, MetaMask. On-chain modes need test ETH (Sepolia faucet or a local Hardhat account).

### Option A — use the live deployment (fastest)

1. Open https://decentralized-identity-verification-eight.vercel.app
2. In MetaMask, switch to the **Sepolia** test network (tap the network name at the top of MetaMask → turn on "Show test networks" → Sepolia), and get a little test ETH from a [Sepolia faucet](https://cloud.google.com/application/web3/faucet/ethereum/sepolia).
3. Click **Connect MetaMask** and follow "Using the app" below.

### Option B — full stack locally (Hardhat chain)

```bash
npm install                                       # repo root
npx hardhat test                                  # optional sanity check (15 tests)
npx hardhat node                                  # terminal 1: local chain on :8545
npx hardhat run scripts/deploy.js --network localhost   # terminal 2: deploy

cd server && npm install                          # terminal 3: IPFS proxy
DEV_LOCAL_STORE=1 WALLET_AUTH=1 node ipfs-server.js     # local-store mode (:8787), no Pinata key needed
# …or real Pinata:  PINATA_JWT=<your-key> WALLET_AUTH=1 node ipfs-server.js

cd frontend && cp .env.example .env               # terminal 4 — set:
#   VITE_CONTRACT_ADDRESS=<address from the deploy step>
#   VITE_CHAIN_ID=31337
#   VITE_IPFS_PROXY_URL=http://localhost:8787
npm install && npm run dev                        # http://localhost:5173
```

Point MetaMask at the Hardhat network (`http://127.0.0.1:8545`, chain `31337`) and import a test account printed by `npx hardhat node`. The deployer is the contract owner and a verifier by default.

### Option C — your own Sepolia deployment

1. Root `.env`: `SEPOLIA_RPC_URL` + a **testnet-only** `PRIVATE_KEY` (never commit it; no mainnet deployment is configured).
2. `npm run deploy:sepolia` — the address is written to `deployments/sepolia.json`.
3. Run the proxy with your `PINATA_JWT` (server-side only) and set `frontend/.env` to your contract, `VITE_CHAIN_ID=11155111`, and your proxy URL.
4. `cd frontend && npm install && npm run dev` — connect MetaMask on Sepolia.

### Option D — demo mode (no chain)

```bash
cd frontend && npm install && npm run dev         # leave VITE_CONTRACT_ADDRESS empty
```

Registration is local-only and clearly labelled; verifier actions are disabled (no simulated verification).

### Using the app

1. **Connect MetaMask** (Sepolia for the live deployment).
2. Open **Encryption key & recovery** → **Generate key + download backup**. Keep the backup safe — it is the only way to decrypt your profile.
3. Fill in the form → **Create encrypted identity**. MetaMask asks for one signature (authorises the IPFS upload) and one transaction (registration). Status: **Pending**.
4. A **verifier** opens the Verifier tab, looks your address up, and verifies you → your profile shows **Verified** and decrypts with your key.
5. Verifiers can **issue Verifiable Credentials**; anyone can paste a credential into **Check a credential** to see its signature validity and on-chain trust.

---

## Project Structure

```
decentralized-identity-verification/
├── contracts/
│   └── IdentityVerification.sol      # State machine, verifiers, credentials, history, DID
├── frontend/                         # React + Vite app (deployed to Vercel)
│   ├── public/fonts/                 # Self-hosted Space Grotesk + IBM Plex (woff2)
│   ├── src/
│   │   ├── App.jsx                   # Shell, wallet, network guard
│   │   ├── components/               # UserDashboard, VerifierDashboard, TrustVerdict, ui
│   │   ├── lib/                      # contract, crypto, ipfs, vc, did
│   │   ├── fonts.css / styles.css    # Design system
│   │   └── main.jsx
│   ├── vercel.json                   # Vite build → dist
│   └── vite.config.js
├── server/
│   └── ipfs-server.js                # Pinata proxy: wallet-signature auth + rate limits (Render)
├── scripts/
│   ├── deploy.js                     # Contract deployment
│   ├── test-*.mjs / test-*.js        # Crypto, proxy, VC trust, Sepolia E2E suites
│   └── make-review-vcs.js            # Real Active/Revoked/Unknown credentials for review
├── test/                             # Hardhat contract tests
├── demo/
│   ├── demo-tour.mp4                 # Full walkthrough video (Playwright-recorded)
│   └── demo-poster.png
├── deployments/sepolia.json          # Deployed contract record
├── render.yaml                       # Proxy service definition (Render)
├── hardhat.config.js
└── DEVELOPMENT_REPORT.md             # Build history and design decisions
```

---

## Security Model

- **Personal data never touches the chain or any server in plaintext.** Servers see ciphertext envelopes only; the proxy validates envelope shape without being able to decrypt it.
- **The Pinata JWT exists only in the proxy's server environment** — never in the frontend, the bundle, the repo, or logs. Production bundles are scanned for secrets before deployment is reported.
- **Uploads are authorised per-wallet, per-request** (signed timestamp, 5-minute freshness), so a leaked frontend — there is nothing to leak — cannot be used to pin arbitrary data.
- **CORS is configured for browser access but is not treated as a security control.**
- **Testnet only.** The Sepolia deployment uses a dedicated testnet wallet; no mainnet deployment is configured and no real funds are involved.

## Limitations (explicit)

- **VC proof:** EIP-191 `personal_sign` over canonical JSON is *not* a registered W3C Data Integrity proof suite, and this is not VC-JWT. The VC *data model* is W3C-shaped; issuer authorisation and revocation are enforced on-chain. For full standards compliance, migrate the proof to a Data Integrity suite (e.g. `ecdsa-sd-2023`) or VC-JWT with a DID resolver service.
- **DID resolution:** local resolver only — it builds the DID Document from the identifier and optionally checks the account on the connected network. No Universal Resolver / ERC-1056 registry events are read.
- **Key recovery:** there is no recovery service and no backdoor. Either of your own backups restores access (plain key file, or password-protected file + password); lose both and the encrypted metadata is unrecoverable, by design.
- **Proxy hosting:** the Render free tier sleeps after ~15 minutes idle; the first upload afterwards takes ~30–60s. The Pinata key in use has no unpin scope, which the app does not need.
