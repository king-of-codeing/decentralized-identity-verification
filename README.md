# Decentralized Identity Verification System

Secure digital identities on blockchain: **Solidity + React + MetaMask + Ethereum + IPFS**.
Current version — AES-256-GCM encrypted IPFS metadata, proxy-only Pinata access, verifier-issued credentials, network-correct DIDs, strict contract state machine.

## Demo

**Live app:** https://decentralized-identity-verification-eight.vercel.app (Sepolia testnet — connect MetaMask on Sepolia)

[![Watch the demo tour](demo/demo-poster.png)](demo/demo-tour.mp4)

▶ **[Watch the full demo tour (MP4, 2m 24s)](demo/demo-tour.mp4)** — recorded with Playwright driving a real browser session; every transaction in the video is a real Sepolia transaction (the demo identity goes Pending → Verified → credential issued → Revoked on-chain).

The tour covers:
1. The landing page and connecting a wallet
2. Generating the encryption key and downloading its backup
3. Creating an identity — client-side encryption, IPFS upload, on-chain registration with live progress
4. A verifier looking the subject up and verifying the identity on-chain
5. Issuing a Verifiable Credential
6. The user's Verified profile, decrypted locally with their key
7. Checking credentials — a **Trusted** verdict, and a revoked credential shown as **not trusted**
8. Revoking the identity (permanent, and labelled as a destructive action)

## Features
- **Smart-contract verification** — register / update / verify / revoke, verifier-only actions, owner-managed verifier list, on-chain history, re-registration guard for verified identities, credential issuance and revocation recorded on-chain (`issueCredential` / `revokeCredential`, with `credentialStatus` checks).
- **Encrypted IPFS storage** — identity metadata is encrypted in the browser with **AES-256-GCM** (random 256-bit key, fresh nonce per upload) *before* upload; only ciphertext + non-sensitive envelope metadata go to IPFS, via the server proxy (`server/ipfs-server.js`) — there is **no frontend Pinata credential at all**. The key exists only in page memory; the user downloads a backup file. **Lose the key file and the metadata is unrecoverable** (on-chain status/history unaffected). Document numbers are SHA-256 hashed locally, never stored raw.
- **User Dashboard** — connect MetaMask and your identity is **automatically restored** (contract → IPFS CID → fetch encrypted envelope → decrypt with your imported key). Register (real tx in on-chain mode), download DID Document, check credentials issued to you.
- **Credential trust** — verification reports *signature validity* and *complete trust* separately. Trust requires on-chain status **Active** (Unknown/Revoked fail), the on-chain issuer matching the signature signer and the credential issuer DID, and the on-chain subject matching the credential subject DID.
- **Key backup options** — plain key-file backup, or an optional **password-protected backup** (PBKDF2-HMAC-SHA256, 250k iterations, AES-256-GCM wrapping). **Either backup restores access**: import the plain key file as-is, or import the password-protected file together with its password — both load the same identity key and can decrypt your IPFS metadata, provided you retain the required file (and, for the protected backup, the password). Keys and passwords are never stored in local/session storage.
- **Proxy authentication & abuse protection** — browser uploads to `/pin` are authenticated by **wallet signature**: the connected wallet signs `decentralized-identity-ipfs-pin:<unix-ms>` (personal_sign / EIP-191), the proxy recovers the signer with `ethers.verifyMessage`, requires the timestamp to be fresh (5-minute window), and applies a per-wallet pin rate limit on top of per-IP rate limits, a daily pin quota, and a global rate limit (429 + `Retry-After`). There is **no shared secret in the frontend**: a static token in a `VITE_` variable would be embedded in the built bundle and publicly extractable (verified empirically in an earlier build), so it is not used as authentication. An optional `PROXY_API_KEY` (x-api-key header) remains available for server-to-server callers only and must never be placed in a frontend variable. CORS is configured for browser access but is **not** a security control and is not treated as one. The Pinata JWT exists **only** in the proxy server's environment and never reaches the frontend.
- **History pagination** — both dashboards page through on-chain history with Load More (`getHistoryPaginated`, 5 per page) until every record is retrieved.
- **Verifier-issued credentials** — only an authorised verifier can issue a trusted credential: they sign it, and the contract records issuance (`issueCredential`, subject must be Verified) plus revocation status. Self-issued credentials are rejected. Proof is EIP-191 over canonical JSON — see Limitations.
- **Verifier Dashboard** — look up any identity by wallet, see its on-chain history, verify/revoke with real transactions (fails unless your wallet is an authorised verifier).
- **DID** — network-correct `did:ethr`: mainnet `did:ethr:0x…`, other chains `did:ethr:0x<chainIdHex>:0x…` (Sepolia `0xaa36a7`). DID Document export + a **local** resolver (not the Universal Resolver, and no ERC-1056 registry lookups — see Limitations).
- **Demo mode** — with no contract address set, registration is local-only and clearly labelled; verifier actions are disabled (no simulated verification).

## Run it

**Prerequisites:** Node.js 18+, and MetaMask in your browser. For on-chain modes you also need a wallet with test ETH (Sepolia faucet, or a local Hardhat account).

### Option A — use the live Sepolia deployment (fastest)
1. Open https://decentralized-identity-verification-eight.vercel.app
2. In MetaMask, switch to the **Sepolia** test network (Settings → Advanced → "Show test networks" if it isn't listed) and get a little test ETH from a Sepolia faucet.
3. Click **Connect MetaMask** and follow "Using the app" below.

The live deployment uses contract `0xdABfd130817a9cC0c39147136dC9BD54Dcd4059D` on Sepolia (chain `11155111`) and the IPFS proxy at `https://decentralized-identity-ipfs-proxy.onrender.com` (free tier — the first upload after idle can take ~30–60s while it wakes).

### Option B — run the full stack locally (Hardhat chain)
```bash
npm install                                  # repo root: contract + scripts
npx hardhat test                             # 15 contract tests (optional sanity check)
npx hardhat node                             # terminal 1: local chain on :8545
npx hardhat run scripts/deploy.js --network localhost   # terminal 2: deploy the contract

cd server && npm install                     # terminal 3: IPFS proxy
DEV_LOCAL_STORE=1 WALLET_AUTH=1 node ipfs-server.js     # local-store mode, no Pinata key needed (:8787)
# …or real Pinata: PINATA_JWT=<your-key> WALLET_AUTH=1 node ipfs-server.js   (JWT stays server-side, always)

cd frontend && cp .env.example .env          # terminal 4: set the values below, then
npm install && npm run dev                   # http://localhost:5173
```
`frontend/.env` for this mode:
```bash
VITE_CONTRACT_ADDRESS=<address printed by the deploy step>
VITE_CHAIN_ID=31337
VITE_IPFS_PROXY_URL=http://localhost:8787
```
Point MetaMask at the Hardhat local network (`http://127.0.0.1:8545`, chain `31337`) and import one of the test accounts `npx hardhat node` prints. The deployer account is the contract owner and a verifier by default.

### Option C — Sepolia with your own deployment
1. Put a Sepolia RPC URL (`SEPOLIA_RPC_URL`) and a **testnet-only** private key (`PRIVATE_KEY`) in the root `.env` — never commit it. No mainnet deployment is configured.
2. `npm run deploy:sepolia` and note the contract address (also written to `deployments/sepolia.json`).
3. Run the proxy with your `PINATA_JWT` (server-side only) and set `frontend/.env`:
```bash
VITE_CONTRACT_ADDRESS=<your deployed address>
VITE_CHAIN_ID=11155111
VITE_IPFS_PROXY_URL=http://localhost:8787
```
4. `cd frontend && npm install && npm run dev`, connect MetaMask on Sepolia.

### Option D — demo mode (no chain)
```bash
cd frontend && npm install && npm run dev    # leave VITE_CONTRACT_ADDRESS empty
```
Registration is local-only and clearly labelled; verifier actions are disabled (no simulated verification).

### Using the app
1. **Connect MetaMask** (Sepolia for the live deployment).
2. Open **Encryption key & recovery** → **Generate key + download backup**. Keep the backup file safe — it is the only way to decrypt your profile.
3. Fill in the create form → **Create encrypted identity**. MetaMask asks for one signature (authorises the IPFS upload) and one transaction (the on-chain registration). Your identity starts as **Pending**.
4. A **verifier** opens the Verifier tab, looks your wallet address up, and verifies you on-chain → your profile shows **Verified** and decrypts with your key.
5. A verifier can also **issue a Verifiable Credential** to you; anyone can paste a credential into **Check a credential** to see its signature validity and on-chain trust (Active / Revoked / Unknown).

## Limitations (explicit)
- **VC proof:** EIP-191 `personal_sign` over canonical JSON is *not* a registered W3C Data Integrity proof suite and this is not VC-JWT. The VC *data model* is W3C-shaped; issuer authorisation and revocation are enforced on-chain. For full standards compliance, migrate the proof to a Data Integrity suite (e.g. `ecdsa-sd-2023`) or VC-JWT with a DID resolver service.
- **DID resolution:** local resolver only — it builds the DID Document from the identifier and optionally checks the account on the connected network. No Universal Resolver / ERC-1056 registry events are read.
- **Pinata:** real Pinata upload/retrieval **has** been tested end-to-end through the proxy (pin → gateway fetch byte-identical → decrypt round-trip), and the live deployment uses it via the Render-hosted proxy. The proxy also has a local-store development mode (`DEV_LOCAL_STORE=1`), labelled as such in code and tests. The configured Pinata key has no unpin scope, which the app does not need.
- **Encryption key recovery:** there is no recovery service and no backdoor — but either of your own backups restores access: the plain key file alone, or the password-protected backup file + its password. Lose both files (or the protected file's password) and the encrypted metadata is unrecoverable, by design.

## Tests
- `npx hardhat test` — 15 smart-contract tests (state machine, unauthorised verify/revoke/issue, CID validation, pagination, credential lifecycle, chain-aware DID)
- `npx hardhat run scripts/test-vc-trust.js` — 6 credential-trust scenarios against a local contract: Active = trusted; Unknown, Revoked, issuer mismatch and subject mismatch = NOT trusted (signature validity is reported separately from trust)
- `node scripts/test-crypto-ipfs.mjs` — 12 checks: encryption, no-plaintext envelope, proxy upload/retrieval round-trip (local-store mode), tamper + wrong-key failure, size/CID validation
- `node scripts/test-key-backup.mjs` — 7 checks: PBKDF2 password-protected key backup (wrong password rejected), proxy API-key auth (401s), pin rate limiting (429 + Retry-After)
- `node scripts/test-proxy-cors.mjs` — browser preflight (OPTIONS) + API-key (server-to-server) upload flow against the proxy
- `node scripts/test-proxy-wallet-auth.mjs` — wallet-signature auth for `/pin`: no headers → 401, valid signature → 200, stale timestamp → 401, signature/address mismatch → 401, browser preflight allows the wallet headers
- `node scripts/test-vc.mjs` — 10 checks: verifier issuance, self-issuance refusal, tampering, wrong signer, expiry, DID formats
- `cd frontend && npm run build` — production build
