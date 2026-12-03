// AES-256-GCM client-side encryption (WebCrypto). Works in browsers and Node 19+.
// KEY HANDLING: the key exists ONLY in this module's memory while the page is open.
// It is NEVER written to localStorage/sessionStorage/cookies. The user exports it as a
// backup file at registration and imports it again to decrypt later.
// RECOVERY LIMITATION: if the user loses the exported key file, the encrypted IPFS
// metadata CANNOT be recovered - not by the contract, not by a verifier, not by Pinata.
// On-chain data (status, history, hashes) is unaffected.
let memoryKey = null; // CryptoKey, memory only
const enc = new TextEncoder(), dec = new TextDecoder();
export const b64 = (buf) => { let s = ""; new Uint8Array(buf).forEach(b => s += String.fromCharCode(b)); return btoa(s); };
export const unb64 = (s) => Uint8Array.from(atob(s), c => c.charCodeAt(0));

export async function generateKey() {
  const raw = crypto.getRandomValues(new Uint8Array(32)); // 256-bit, CSPRNG
  memoryKey = await crypto.subtle.importKey("raw", raw, "AES-GCM", true, ["encrypt", "decrypt"]);
  return b64(raw); // caller offers this as a downloadable backup, then it should not be kept in JS strings longer than needed
}
export async function importKey(b64raw) {
  const raw = unb64(b64raw.trim());
  if (raw.length !== 32) throw new Error("Invalid key: expected a 32-byte AES-256 key (base64).");
  memoryKey = await crypto.subtle.importKey("raw", raw, "AES-GCM", true, ["encrypt", "decrypt"]);
  return true;
}
export function hasKey() { return Boolean(memoryKey); }
export function forgetKey() { memoryKey = null; }

/// Encrypt the COMPLETE sensitive payload. Output envelope contains only ciphertext + non-sensitive metadata.
export async function encryptPayload(obj, subjectDid) {
  if (!memoryKey) throw new Error("No encryption key in memory. Generate or import your key first.");
  const iv = crypto.getRandomValues(new Uint8Array(12)); // 96-bit GCM nonce, never reused with same key (fresh per encryption)
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, memoryKey, enc.encode(JSON.stringify(obj)));
  return { type: "encrypted-identity", version: 1, alg: "AES-256-GCM", subject: subjectDid, iv: b64(iv), ciphertext: b64(ct), createdAt: new Date().toISOString() };
}
/// Decrypt an envelope. Throws (GCM authentication failure) on a wrong key or tampered ciphertext - by design.
export async function decryptPayload(envelope) {
  if (!memoryKey) throw new Error("No encryption key in memory. Import your key backup first.");
  if (envelope?.alg !== "AES-256-GCM" || !envelope.iv || !envelope.ciphertext) throw new Error("Not an AES-256-GCM encrypted envelope.");
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(envelope.iv) }, memoryKey, unb64(envelope.ciphertext));
  return JSON.parse(dec.decode(pt));
}
export async function sha256Hex(text) { const b = await crypto.subtle.digest("SHA-256", enc.encode(text)); return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join(""); }
