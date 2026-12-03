# Development Report — Decentralized Identity Verification System
Current state as of 2026-12-04 · Owner: Navaneeth (GitHub: king-of-codeing)
History: built v1, hardened through three review-driven correction passes; full commit history is in Git.

## What the system does
- Solidity contract (`IdentityVerification.sol`): identity state machine None → Pending → Verified → Revoked, verifier management, CID validation, paginated history, credential issuance/revocation records, chain-aware `did:ethr` DIDs. Only hashes + CIDs on-chain.
- React frontend: User and Verifier dashboards (tabbed), MetaMask transactions, automatic profile restore (contract → IPFS → decrypt), Load More history pagination (5/page via `getHistoryPaginated`) in both dashboards.
- Encryption: identity metadata is AES-256-GCM encrypted in the browser before upload; only ciphertext envelopes reach IPFS. Keys exist only in page memory. Backups: plain key file, or password-protected (PBKDF2-HMAC-SHA256, 250,000 iterations + AES-256-GCM). Lost key/password = metadata unrecoverable, by design.
- IPFS: all Pinata access goes through `server/ipfs-server.js` (credential server-side only; no frontend Pinata setting exists). Proxy protections: optional API-key auth on /pin, global + pin-specific rate limits with Retry-After, daily pin quota, 256 KB body limit, encrypted-envelope validation (plaintext refused), CORS allowlist (documented as NOT a security control).
- Credentials: W3C VC data model, issued only by authorised verifiers (verifier signs; contract enforces role + Verified subject and records status). Verification separates **signature validity** from **complete trust**: trust requires on-chain status Active plus on-chain issuer/subject matching the credential and signature. Unknown/Revoked/mismatched = not trusted.

## Test results (all run 2026-12-04 on this system)
- `npx hardhat test` — **15 passing, 0 failing**
- `npx hardhat run scripts/test-vc-trust.js` — **6/6 scenarios PASS** (Active trusted; Unknown not trusted; Revoked not trusted; issuer mismatch not trusted; subject mismatch not trusted; no-contract = trust not established)
- `node scripts/test-crypto-ipfs.mjs` — **12/12 PASS** (proxy local-store mode — NOT a Pinata test)
- `node scripts/test-key-backup.mjs` — **7/7 PASS** (protected backup round-trip, wrong password, proxy 401 auth, 429 pin rate limit)
- `node scripts/test-vc.mjs` — **10/10 PASS**
- `node scripts/test-proxy-cors.mjs` — **8/8 PASS** (browser preflight with `x-api-key` in Access-Control-Request-Headers, authenticated cross-origin upload, 401 without key, retrieval + decryption)
- Frontend production build — **succeeded**, including a build with `VITE_IPFS_PROXY_KEY` configured; that value was then found verbatim in the built bundle, empirically confirming it is publicly extractable (documented as a non-secret quota token, not authentication)
- Secret scan — clean (see below)

## Remaining external requirements (not tested, not claimed)
- **Pinata:** real pin/fetch untested — needs a JWT in the proxy server's environment only.
- **GitHub:** checked 2026-12-04 — no repository named `decentralized-identity-verification` exists under king-of-codeing and the local repo has no remote, so nothing was pushed. The Muse GitHub App cannot create repositories (403, verified earlier). Navaneeth must create the empty repo and select it in the app installation; the local Git history is complete and ready to push. No second repository was created.
- **Sepolia:** not deployed; requires RPC URL + testnet-only key + Navaneeth's separate explicit approval. No mainnet deployment is configured.
- **Vercel:** not connected; no hosting deploy attempted.

## Partially implemented (explicit)
- VC proof is EIP-191 over canonical JSON — not a W3C Data Integrity proof suite, not VC-JWT.
- DID resolution is a local resolver (no Universal Resolver, no ERC-1056 registry state).
- Proxy rate limits/quotas are in-memory and per-instance; multi-instance production should add a gateway/WAF or shared store.
