// End-to-end: AES-256-GCM encrypt -> proxy /pin (LOCAL STORE mode) -> /fetch -> decrypt.
// IMPORTANT: local-store mode tests the proxy + encryption round-trip on this machine.
// It is NOT a Pinata test - no Pinata credentials are available, and none are claimed.
import { spawn } from "child_process";
import * as cryptoLib from "../frontend/src/lib/crypto.js";
const PORT = 8799, BASE = `http://localhost:${PORT}`;
const wait = (ms) => new Promise(r => setTimeout(r, ms));
let fails = 0; const check = (name, cond) => { console.log((cond ? "PASS" : "FAIL") + " - " + name); if (!cond) fails++; };

const srv = spawn("node", ["server/ipfs-server.js"], { env: { ...process.env, PORT: String(PORT), DEV_LOCAL_STORE: "1", MAX_BODY_BYTES: "20000", RATE_LIMIT_MAX: "200" }, stdio: "ignore" });
try {
  for (let i = 0; i < 20; i++) { try { const r = await fetch(BASE + "/health"); if (r.ok) break; } catch {} await wait(150); }
  const health = await (await fetch(BASE + "/health")).json();
  check("proxy health, local-store mode labelled", health.ok && health.localStoreMode === true && health.pinataConfigured === false);

  const keyBackup = await cryptoLib.generateKey();
  const payload = { name: "Asha Verma", email: "asha@example.com", country: "India", docType: "Passport", docHash: "abc123" };
  const env = await cryptoLib.encryptPayload(payload, "did:ethr:0xaa36a7:0x0000000000000000000000000000000000000001");
  const envJson = JSON.stringify(env);
  check("envelope contains NO plaintext PII", !envJson.includes("Asha") && !envJson.includes("asha@example") && !envJson.includes("Passport"));
  check("envelope is AES-256-GCM with iv+ciphertext", env.alg === "AES-256-GCM" && !!env.iv && !!env.ciphertext);

  const plain = await fetch(BASE + "/pin", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ envelope: { type: "plaintext", name: "Asha Verma" } }) });
  check("proxy REFUSES plaintext envelope (400)", plain.status === 400);

  const up = await fetch(BASE + "/pin", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ envelope: env }) });
  const upData = await up.json();
  check("proxy /pin accepted encrypted envelope", up.ok && !!upData.cid && String(upData.mode).includes("local-store"));

  const fetched = await (await fetch(BASE + "/fetch/" + upData.cid)).json();
  check("retrieval returns the same envelope", fetched.ciphertext === env.ciphertext);
  const decrypted = await cryptoLib.decryptPayload(fetched);
  check("decryption after retrieval restores payload", JSON.stringify(decrypted) === JSON.stringify(payload));

  const tampered = { ...fetched, ciphertext: fetched.ciphertext.slice(0, -4) + "AAAA" };
  let tamperFailed = false; try { await cryptoLib.decryptPayload(tampered); } catch { tamperFailed = true; }
  check("tampered ciphertext fails decryption (GCM auth)", tamperFailed);

  await cryptoLib.generateKey(); // different random key, in memory
  let wrongKeyFailed = false; try { await cryptoLib.decryptPayload(fetched); } catch { wrongKeyFailed = true; }
  check("wrong encryption key fails decryption", wrongKeyFailed);
  await cryptoLib.importKey(keyBackup);
  check("correct key backup re-imports and decrypts", (await cryptoLib.decryptPayload(fetched)).email === payload.email);

  const big = await fetch(BASE + "/pin", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ envelope: { ...env, ciphertext: "A".repeat(30000) } }) });
  check("oversized request rejected (413)", big.status === 413);

  const badCid = await fetch(BASE + "/fetch/not%20a%20cid!!");
  check("invalid CID rejected (400)", badCid.status === 400);
} finally { srv.kill(); }
console.log(fails === 0 ? "ALL CRYPTO/IPFS-PROXY TESTS PASSED" : `${fails} FAILURES`);
process.exit(fails ? 1 : 0);
