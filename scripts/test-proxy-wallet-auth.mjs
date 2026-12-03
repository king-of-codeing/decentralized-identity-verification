// Wallet-signature proxy auth tests. Run: node scripts/test-proxy-wallet-auth.mjs
// Starts the proxy in local-store mode with WALLET_AUTH=1 and checks:
// no headers -> 401, valid wallet signature -> 200 + decrypt round-trip,
// stale timestamp -> 401, signature/address mismatch -> 401, forged signature -> 401,
// CORS preflight allows the wallet headers.
import { spawn } from "node:child_process";
import { Wallet } from "ethers";
import { webcrypto } from "node:crypto";

let fails = 0; const check = (n, c) => { console.log((c ? "PASS" : "FAIL") + " - " + n); if (!c) fails++; };
const PORT = 8894, BASE = `http://127.0.0.1:${PORT}`;
const env = { ...process.env, PORT: String(PORT), DEV_LOCAL_STORE: "1", WALLET_AUTH: "1", CORS_ORIGINS: "https://dapp.example" };
const srv = spawn("node", ["server/ipfs-server.js"], { env, stdio: "ignore" });
const wait = (ms) => new Promise(r => setTimeout(r, ms));
async function envelope() {
  const key = await webcrypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const ct = await webcrypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify({ name: "Wallet Auth Test" })));
  const b64 = (b) => Buffer.from(b).toString("base64");
  return { env: { type: "encrypted-identity", alg: "AES-256-GCM", iv: b64(iv), ciphertext: b64(ct) }, key, iv };
}
async function pin(headers, envObj) {
  const r = await fetch(`${BASE}/pin`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify({ envelope: envObj }) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
try {
  for (let i = 0; i < 20; i++) { try { const h = await fetch(`${BASE}/health`); if (h.ok) { const d = await h.json(); check("health reports walletAuth on", d.walletAuth === true); break; } } catch {} await wait(250); }

  const wallet = Wallet.createRandom();
  const other = Wallet.createRandom();
  const { env: envObj, key, iv } = await envelope();
  const sign = async (w, ts) => ({ "x-wallet-address": w.address, "x-wallet-signature": await w.signMessage(`decentralized-identity-ipfs-pin:${ts}`), "x-wallet-timestamp": String(ts) });

  const noAuth = await pin({}, envObj);
  check("no auth headers -> 401", noAuth.status === 401);

  const good = await pin(await sign(wallet, Date.now()), envObj);
  check("valid wallet signature -> 200 + cid", good.status === 200 && Boolean(good.body.cid));

  const fetched = await (await fetch(`${BASE}/fetch/${good.body.cid}`)).json();
  const pt = await webcrypto.subtle.decrypt({ name: "AES-GCM", iv: Buffer.from(fetched.iv, "base64") }, key, Buffer.from(fetched.ciphertext, "base64"));
  check("retrieval decrypts to the original payload", JSON.parse(new TextDecoder().decode(pt)).name === "Wallet Auth Test");

  const stale = await pin(await sign(wallet, Date.now() - 10 * 60 * 1000), envObj);
  check("stale timestamp (10 min old) -> 401", stale.status === 401);

  const mismatched = await sign(other, Date.now()); mismatched["x-wallet-address"] = wallet.address;
  const mm = await pin(mismatched, envObj);
  check("signature/address mismatch -> 401", mm.status === 401);

  const forged = await pin({ "x-wallet-address": wallet.address, "x-wallet-signature": "0x" + "11".repeat(65), "x-wallet-timestamp": String(Date.now()) }, envObj);
  check("forged signature -> 401", forged.status === 401);

  const pre = await fetch(`${BASE}/pin`, { method: "OPTIONS", headers: { Origin: "https://dapp.example", "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type,x-wallet-address,x-wallet-signature,x-wallet-timestamp" } });
  const allow = pre.headers.get("access-control-allow-headers") || "";
  check("CORS preflight allows wallet headers from allowlisted origin", pre.status === 204 && allow.includes("x-wallet-signature") && pre.headers.get("access-control-allow-origin") === "https://dapp.example");
} finally { srv.kill(); }
console.log(fails === 0 ? "ALL WALLET-AUTH TESTS PASSED" : fails + " FAILED");
process.exit(fails ? 1 : 0);
