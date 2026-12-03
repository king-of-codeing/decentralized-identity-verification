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
// ---- Optional password-protected key backup ----
// PBKDF2-HMAC-SHA256 (250,000 iterations, random 16-byte salt) derives a wrapping key;
// the raw identity key is then encrypted with AES-256-GCM (random IV) under it.
// Neither the identity key nor the password is ever persisted by this code.
const PBKDF2_ITERATIONS = 250000;
async function deriveWrappingKey(password, salt) {
  const base = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: PBKDF2_ITERATIONS, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
export async function exportKeyWithPassword(password) {
  if (!memoryKey) throw new Error("No key in memory to back up.");
  if (!password || password.length < 8) throw new Error("Use a backup password of at least 8 characters.");
  const raw = await crypto.subtle.exportKey("raw", memoryKey);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const wrap = await deriveWrappingKey(password, salt);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, wrap, raw);
  return { type: "password-protected-key-backup", version: 1, kdf: "PBKDF2-HMAC-SHA256", iterations: PBKDF2_ITERATIONS, salt: b64(salt), iv: b64(iv), ciphertext: b64(ct) };
}
export async function importKeyWithPassword(backup, password) {
  if (backup?.type !== "password-protected-key-backup") throw new Error("Not a password-protected key backup file.");
  const wrap = await deriveWrappingKey(password, unb64(backup.salt));
  let raw;
  try { raw = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(backup.iv) }, wrap, unb64(backup.ciphertext)); }
  catch { throw new Error("Wrong backup password (or corrupted backup file)."); }
  if (raw.byteLength !== 32) throw new Error("Decrypted key has an unexpected length.");
  memoryKey = await crypto.subtle.importKey("raw", raw, "AES-GCM", true, ["encrypt", "decrypt"]);
  return true;
}
export async function sha256Hex(text) { const b = await crypto.subtle.digest("SHA-256", enc.encode(text)); return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join(""); }
