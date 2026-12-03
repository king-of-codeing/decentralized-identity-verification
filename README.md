# Decentralized Identity Verification System

Secure digital identities on blockchain: **Solidity + React + MetaMask + Ethereum + IPFS**.
Current version — AES-256-GCM encrypted IPFS metadata, proxy-only Pinata access, verifier-issued credentials, network-correct DIDs, strict contract state machine.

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

## Run (demo)
```bash
cd frontend && npm install && npm run dev   # http://localhost:5173
```

## Run (on-chain, local Hardhat chain)
```bash
npm install && npx hardhat test              # 15 contract tests
npx hardhat node                             # terminal 1
npx hardhat run scripts/deploy.js --network localhost   # terminal 2
cd frontend && cp .env.example .env          # set VITE_CONTRACT_ADDRESS + VITE_CHAIN_ID=31337
npm install && npm run dev                   # MetaMask -> Hardhat local network
```

## IPFS (real Pinata)
```bash
PINATA_JWT=<your-key> PROXY_API_KEY=<shared-app-token> node server/ipfs-server.js    # Pinata key stays server-side, always
# frontend .env: VITE_IPFS_PROXY_URL=http://localhost:8787
```

## Sepolia
Deploy with a Sepolia RPC URL + a **testnet-only** private key in the root `.env` (never commit it). No mainnet deployment is configured.

## Limitations (explicit)
- **VC proof:** EIP-191 `personal_sign` over canonical JSON is *not* a registered W3C Data Integrity proof suite and this is not VC-JWT. The VC *data model* is W3C-shaped; issuer authorisation and revocation are enforced on-chain. For full standards compliance, migrate the proof to a Data Integrity suite (e.g. `ecdsa-sd-2023`) or VC-JWT with a DID resolver service.
- **DID resolution:** local resolver only — it builds the DID Document from the identifier and optionally checks the account on the connected network. No Universal Resolver / ERC-1056 registry events are read.
- **Pinata:** real Pinata upload/retrieval has **not** been tested (no credentials provided). The proxy round-trip was tested end-to-end in its local-store development mode, which is labelled as such in code and tests.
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
