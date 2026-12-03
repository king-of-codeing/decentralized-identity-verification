// Browser-flow test for the IPFS proxy with VITE_IPFS_PROXY_KEY configured:
//  1) CORS preflight exactly as a browser sends it (OPTIONS + Origin +
//     Access-Control-Request-Headers: content-type,x-api-key) - this FAILED before
//     x-api-key was added to Access-Control-Allow-Headers.
//  2) The actual cross-origin POST /pin upload carrying the x-api-key header.
//  3) The same upload without the key (401) and the /fetch retrieval.
// Uses the proxy local-store mode - NOT a Pinata test.
import { spawn } from "child_process";
import * as cryptoLib from "../frontend/src/lib/crypto.js";
let fails = 0; const check = (n, c) => { console.log((c ? "PASS" : "FAIL") + " - " + n); if (!c) fails++; };
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const PORT = 8802, BASE = `http://localhost:${PORT}`, ORIGIN = "http://localhost:5173", KEY = "test-proxy-key";
const srv = spawn("node", ["server/ipfs-server.js"], { env: { ...process.env, PORT: String(PORT), DEV_LOCAL_STORE: "1", PROXY_API_KEY: KEY, CORS_ORIGINS: ORIGIN }, stdio: "ignore" });
try {
  for (let i = 0; i < 20; i++) { try { const r = await fetch(BASE + "/health"); if (r.ok) break; } catch {} await wait(150); }

  const pre = await fetch(BASE + "/pin", { method: "OPTIONS", headers: { Origin: ORIGIN, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type,x-api-key" } });
  check("preflight returns 204", pre.status === 204);
  check("preflight allows the app origin", pre.headers.get("access-control-allow-origin") === ORIGIN);
  const allow = (pre.headers.get("access-control-allow-headers") || "").toLowerCase();
  check("preflight Allow-Headers includes x-api-key", allow.includes("x-api-key"));
  check("preflight Allow-Headers includes content-type", allow.includes("content-type"));

  await cryptoLib.generateKey();
  const env = await cryptoLib.encryptPayload({ name: "Browser Flow", email: "b@example.com" }, "did:ethr:0xaa36a7:0x0000000000000000000000000000000000000001");
  const up = await fetch(BASE + "/pin", { method: "POST", headers: { Origin: ORIGIN, "Content-Type": "application/json", "x-api-key": KEY }, body: JSON.stringify({ envelope: env }) });
  const upData = await up.json().catch(() => ({}));
  check("cross-origin upload with x-api-key succeeds (200 + CID)", up.status === 200 && !!upData.cid);
  check("upload response carries the app origin (browser can read it)", up.headers.get("access-control-allow-origin") === ORIGIN);

  const noKey = await fetch(BASE + "/pin", { method: "POST", headers: { Origin: ORIGIN, "Content-Type": "application/json" }, body: JSON.stringify({ envelope: env }) });
  check("cross-origin upload without key is rejected (401)", noKey.status === 401);

  const fetched = await (await fetch(BASE + "/fetch/" + upData.cid, { headers: { Origin: ORIGIN } })).json();
  check("retrieval after browser upload decrypts correctly", (await cryptoLib.decryptPayload(fetched)).email === "b@example.com");
} finally { srv.kill(); }
console.log(fails === 0 ? "ALL PROXY CORS / BROWSER-FLOW TESTS PASSED" : `${fails} FAILURES`);
process.exit(fails ? 1 : 0);
