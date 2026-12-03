// Pinata proxy - the ONLY place a Pinata credential exists (server env PINATA_JWT).
// Protections: request-size limit, encrypted-envelope validation, per-IP rate limit,
// CORS allowlist, upstream timeout, structured errors. Keys are never logged.
// Modes: PINATA_JWT set -> real Pinata. DEV_LOCAL_STORE=1 -> local content store for
// development/testing ONLY (returned CIDs are local, not on the public IPFS network).
const http = require("http");
const fs = require("fs"); const path = require("path"); const crypto = require("crypto");
const PORT = process.env.PORT || 8787;
const MAX_BODY = Number(process.env.MAX_BODY_BYTES || 262144);       // 256 KB
const RATE_MAX = Number(process.env.RATE_LIMIT_MAX || 60);           // per window per IP
const RATE_WINDOW = Number(process.env.RATE_LIMIT_WINDOW_MS || 60000);
const ORIGINS = (process.env.CORS_ORIGINS || "http://localhost:5173").split(",").map(s => s.trim());
const LOCAL = process.env.DEV_LOCAL_STORE === "1";
const STORE = path.join(__dirname, ".local-ipfs-store");
if (LOCAL) fs.mkdirSync(STORE, { recursive: true });
const hits = new Map();
function rateLimited(ip) { const now = Date.now(); const a = (hits.get(ip) || []).filter(t => now - t < RATE_WINDOW); a.push(now); hits.set(ip, a); return a.length > RATE_MAX; }
// Stricter, separate limits for the expensive /pin route + a daily pin quota per IP (in-memory:
// resets on restart and is per-instance - front this with a real gateway/WAF for multi-instance production).
const PIN_RATE_MAX = Number(process.env.PIN_RATE_LIMIT_MAX || 10);
const PIN_QUOTA_DAY = Number(process.env.PIN_DAILY_QUOTA || 1000);
const pinHits = new Map(), pinDay = new Map();
function pinLimited(ip) { const now = Date.now(); const a = (pinHits.get(ip) || []).filter(t => now - t < RATE_WINDOW); a.push(now); pinHits.set(ip, a); return a.length > PIN_RATE_MAX; }
function pinQuotaExceeded(ip) { const day = new Date().toISOString().slice(0, 10); const k = ip + "@" + day; const n = (pinDay.get(k) || 0) + 1; pinDay.set(k, n); return n > PIN_QUOTA_DAY; }
// Authentication for /pin. NOTE: CORS is NOT a security control - it only governs browser
// cross-origin reads; the controls below + rate limits + quotas are the actual access controls.
// PRIMARY (browser): wallet-signature auth (WALLET_AUTH=1). The user's wallet signs
// "decentralized-identity-ipfs-pin:<unix-ms>" with personal_sign (EIP-191); the proxy recovers
// the signer with ethers.verifyMessage and requires a fresh timestamp (5 min window). There is
// NO shared secret in the frontend bundle - a signature is per-user, per-request and expires,
// so nothing publicly extractable can authorise uploads.
// OPTIONAL (server-to-server only): PROXY_API_KEY via x-api-key header. Never put this value in
// a frontend VITE_ variable - it would be publicly extractable from the bundle.
// If neither is configured the proxy logs a loud warning and /pin is unauthenticated (dev only).
const PROXY_API_KEY = process.env.PROXY_API_KEY || "";
const WALLET_AUTH = process.env.WALLET_AUTH === "1";
const cryptoTl = require("crypto");
let ethersLib = null; try { ethersLib = require("ethers"); } catch { /* wallet auth unavailable */ }
const SIG_WINDOW_MS = 5 * 60 * 1000;
const walletPinHits = new Map();
function walletPinLimited(addr) { const now = Date.now(); const a = (walletPinHits.get(addr) || []).filter(t => now - t < RATE_WINDOW); a.push(now); walletPinHits.set(addr, a); return a.length > PIN_RATE_MAX; }
function walletAuthorised(req) {
  if (!ethersLib) return { ok: false, error: "Wallet auth misconfigured on server (ethers missing)" };
  const addr = String(req.headers["x-wallet-address"] || "");
  const sig = String(req.headers["x-wallet-signature"] || "");
  const ts = Number(req.headers["x-wallet-timestamp"] || 0);
  if (!/^0x[0-9a-fA-F]{40}$/.test(addr) || !sig || !ts) return { ok: false, error: "Missing wallet signature headers" };
  if (Math.abs(Date.now() - ts) > SIG_WINDOW_MS) return { ok: false, error: "Signature expired - sign again" };
  let recovered; try { recovered = ethersLib.verifyMessage(`decentralized-identity-ipfs-pin:${ts}`, sig); } catch { return { ok: false, error: "Invalid signature" }; }
  if (recovered.toLowerCase() !== addr.toLowerCase()) return { ok: false, error: "Signature does not match wallet address" };
  if (walletPinLimited(addr.toLowerCase())) return { ok: false, error: "Wallet pin rate limit exceeded", limited: true };
  return { ok: true, address: addr };
}
function apiKeyAuthorised(req) { if (!PROXY_API_KEY) return false; const given = req.headers["x-api-key"] || ""; const a = Buffer.from(String(given)), b = Buffer.from(PROXY_API_KEY); return a.length === b.length && cryptoTl.timingSafeEqual(a, b); }
function authorised(req) {
  if (!WALLET_AUTH && !PROXY_API_KEY) return { ok: true };               // dev mode only (warned at startup)
  if (apiKeyAuthorised(req)) return { ok: true };                        // server-to-server
  if (WALLET_AUTH) return walletAuthorised(req);                         // browser wallet signature
  return { ok: false, error: "Missing or invalid proxy API key" };
}
if (!WALLET_AUTH && !PROXY_API_KEY) console.warn("WARNING: neither WALLET_AUTH nor PROXY_API_KEY is set - /pin is UNAUTHENTICATED. Set WALLET_AUTH=1 in production.");
if (WALLET_AUTH && !ethersLib) console.warn("WARNING: WALLET_AUTH=1 but the ethers package is not installed - wallet auth will fail. Run npm install in server/.");
function cors(req, res) { const o = req.headers.origin; if (o && ORIGINS.includes(o)) res.setHeader("Access-Control-Allow-Origin", o); res.setHeader("Access-Control-Allow-Headers", "Content-Type, x-api-key, x-wallet-address, x-wallet-signature, x-wallet-timestamp"); res.setHeader("Access-Control-Allow-Methods", "POST,GET,OPTIONS"); }
function json(res, code, obj) { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); }
function validEnvelope(e) {
  if (!e || typeof e !== "object") return "envelope must be an object";
  if (e.type !== "encrypted-identity") return "only encrypted-identity envelopes are accepted (plaintext identity data is refused)";
  if (e.alg !== "AES-256-GCM") return "alg must be AES-256-GCM";
  if (typeof e.iv !== "string" || typeof e.ciphertext !== "string") return "iv and ciphertext must be base64 strings";
  if (e.ciphertext.length > 200000) return "ciphertext too large";
  return null;
}
const CID_RE = /^[A-Za-z0-9-]{10,128}$/;
async function pinataPin(envelope) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch("https://api.pinata.cloud/pinning/pinJSONToIPFS", { method: "POST", signal: ctl.signal,
      headers: { Authorization: `Bearer ${process.env.PINATA_JWT}`, "Content-Type": "application/json" },
      body: JSON.stringify({ pinataContent: envelope, pinataMetadata: { name: "encrypted-identity" } }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error("Pinata upstream " + r.status);
    return d.IpfsHash;
  } finally { clearTimeout(t); }
}
async function pinataFetch(cid) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 15000);
  try { const r = await fetch(`https://gateway.pinata.cloud/ipfs/${cid}`, { signal: ctl.signal }); if (!r.ok) throw new Error("gateway " + r.status); return await r.json(); }
  finally { clearTimeout(t); }
}
const localCid = (content) => "bafy-local-" + crypto.createHash("sha256").update(content).digest("hex").slice(0, 44);

http.createServer((req, res) => {
  cors(req, res);
  if (req.method === "OPTIONS") return res.writeHead(204).end();
  const ip = req.socket.remoteAddress || "unknown";
  if (rateLimited(ip)) { res.setHeader("Retry-After", String(Math.ceil(RATE_WINDOW / 1000))); return json(res, 429, { error: "Rate limit exceeded" }); }
  if (req.method === "GET" && req.url === "/health") return json(res, 200, { ok: true, pinataConfigured: Boolean(process.env.PINATA_JWT), localStoreMode: LOCAL, walletAuth: WALLET_AUTH });
  if (req.method === "POST" && req.url === "/pin") {
    const auth = authorised(req); if (!auth.ok) { if (auth.limited) { res.setHeader("Retry-After", String(Math.ceil(RATE_WINDOW / 1000))); return json(res, 429, { error: auth.error }); } return json(res, 401, { error: auth.error || "Unauthorised" }); }
    if (pinLimited(ip)) { res.setHeader("Retry-After", String(Math.ceil(RATE_WINDOW / 1000))); return json(res, 429, { error: "Pin rate limit exceeded" }); }
    if (pinQuotaExceeded(ip)) { res.setHeader("Retry-After", "3600"); return json(res, 429, { error: "Daily pin quota exceeded" }); }
    let body = "", tooBig = false, responded = false;
    req.on("data", c => { if (tooBig) return; body += c; if (body.length > MAX_BODY) { tooBig = true; if (!responded) { responded = true; json(res, 413, { error: "Request too large" }); } } });
    req.on("end", async () => {
      if (tooBig) return; // 413 already sent
      let parsed; try { parsed = JSON.parse(body); } catch { return json(res, 400, { error: "Invalid JSON" }); }
      const err = validEnvelope(parsed.envelope); if (err) return json(res, 400, { error: err });
      try {
        if (LOCAL) { const content = JSON.stringify(parsed.envelope); const cid = localCid(content); fs.writeFileSync(path.join(STORE, cid), content); return json(res, 200, { cid, mode: "local-store-NOT-pinata" }); }
        if (!process.env.PINATA_JWT) return json(res, 503, { error: "PINATA_JWT not configured on server" });
        const cid = await pinataPin(parsed.envelope); return json(res, 200, { cid, mode: "pinata" });
      } catch (e) { return json(res, 502, { error: String(e.message || e) }); }
    }); return;
  }
  const m = req.method === "GET" && req.url.match(/^\/fetch\/(.+)$/);
  if (m) { const cid = decodeURIComponent(m[1]);
    if (!CID_RE.test(cid)) return json(res, 400, { error: "Invalid CID format" });
    (async () => { try {
      if (LOCAL && fs.existsSync(path.join(STORE, cid))) return json(res, 200, JSON.parse(fs.readFileSync(path.join(STORE, cid), "utf8")));
      if (!process.env.PINATA_JWT && !LOCAL) return json(res, 503, { error: "PINATA_JWT not configured on server" });
      return json(res, 200, await pinataFetch(cid));
    } catch (e) { return json(res, 502, { error: String(e.message || e) }); } })(); return;
  }
  return json(res, 404, { error: "Not found" });
}).listen(PORT, () => console.log(`IPFS proxy on :${PORT} pinata=${Boolean(process.env.PINATA_JWT)} localStore=${LOCAL}`));
