// Password-protected key backup tests (PBKDF2 + AES-GCM), plus proxy auth/rate-limit tests.
import { spawn } from "child_process";
import * as cryptoLib from "../frontend/src/lib/crypto.js";
let fails = 0; const check = (n, c) => { console.log((c ? "PASS" : "FAIL") + " - " + n); if (!c) fails++; };
const wait = (ms) => new Promise(r => setTimeout(r, ms));

// --- key backup ---
const rawBackup = await cryptoLib.generateKey();
const payload = { name: "Test Person", email: "t@example.com" };
const env = await cryptoLib.encryptPayload(payload, "did:ethr:0xaa36a7:0x0000000000000000000000000000000000000001");
const prot = await cryptoLib.exportKeyWithPassword("correct horse battery");
check("protected backup has PBKDF2 params and no raw key", prot.kdf.startsWith("PBKDF2") && prot.iterations >= 200000 && !JSON.stringify(prot).includes(rawBackup));
await cryptoLib.generateKey(); // wipe memory key with a different one
let wrongPw = false; try { await cryptoLib.importKeyWithPassword(prot, "wrong password"); } catch { wrongPw = true; }
check("wrong backup password is rejected", wrongPw);
await cryptoLib.importKeyWithPassword(prot, "correct horse battery");
check("correct password restores the key and decrypts earlier data", (await cryptoLib.decryptPayload(env)).email === "t@example.com");
let shortPw = false; try { await cryptoLib.exportKeyWithPassword("short"); } catch { shortPw = true; }
check("short backup password is rejected", shortPw);

// --- proxy auth + pin rate limit ---
const PORT = 8801, BASE = `http://localhost:${PORT}`;
const srv = spawn("node", ["server/ipfs-server.js"], { env: { ...process.env, PORT: String(PORT), DEV_LOCAL_STORE: "1", PROXY_API_KEY: "test-proxy-key", PIN_RATE_LIMIT_MAX: "3", RATE_LIMIT_MAX: "500" }, stdio: "ignore" });
try {
  for (let i = 0; i < 20; i++) { try { const r = await fetch(BASE + "/health"); if (r.ok) break; } catch {} await wait(150); }
  const noKey = await fetch(BASE + "/pin", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ envelope: env }) });
  check("proxy /pin without API key -> 401", noKey.status === 401);
  const badKey = await fetch(BASE + "/pin", { method: "POST", headers: { "Content-Type": "application/json", "x-api-key": "nope" }, body: JSON.stringify({ envelope: env }) });
  check("proxy /pin with wrong API key -> 401", badKey.status === 401);
  let last = null;
  for (let i = 0; i < 4; i++) last = await fetch(BASE + "/pin", { method: "POST", headers: { "Content-Type": "application/json", "x-api-key": "test-proxy-key" }, body: JSON.stringify({ envelope: env }) });
  check("proxy /pin rate limit kicks in (429 + Retry-After)", last.status === 429 && !!last.headers.get("retry-after"));
} finally { srv.kill(); }
console.log(fails === 0 ? "ALL KEY-BACKUP + PROXY-AUTH TESTS PASSED" : `${fails} FAILURES`);
process.exit(fails ? 1 : 0);
