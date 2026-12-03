// IPFS via the server-side proxy ONLY. No Pinata credential exists in the frontend -
// there is deliberately no direct-Pinata code path and no frontend Pinata credential.
// Upload: POST {proxy}/pin  with an ENCRYPTED envelope (see crypto.js).
// Retrieval: GET {proxy}/fetch/:cid, or a public IPFS gateway (read-only, no credentials needed to read).
const PROXY = (import.meta.env.VITE_IPFS_PROXY_URL || "").replace(/\/$/, "");
export function proxyConfigured() { return Boolean(PROXY); }

export async function uploadEncryptedEnvelope(envelope, signer = null) {
  if (!PROXY) return { cid: null, mode: "local-only", note: "No IPFS proxy configured: envelope kept locally (ciphertext only). Configure VITE_IPFS_PROXY_URL for real IPFS." };
  const headers = { "Content-Type": "application/json" };
  // Browser-to-proxy authentication is a WALLET SIGNATURE, not a shared secret: the connected
  // wallet signs "decentralized-identity-ipfs-pin:<unix-ms>" (personal_sign) and the proxy
  // recovers the signer and checks freshness (5-minute window). Nothing secret is baked into
  // this bundle - a signature is per-user, per-request and expires. There is deliberately no
  // VITE_IPFS_PROXY_KEY: a static token in a VITE_ variable would be publicly extractable.
  if (signer) {
    const ts = Date.now();
    const signature = await signer.signMessage(`decentralized-identity-ipfs-pin:${ts}`);
    headers["x-wallet-address"] = await signer.getAddress();
    headers["x-wallet-signature"] = signature;
    headers["x-wallet-timestamp"] = String(ts);
  }
  const r = await fetch(`${PROXY}/pin`, { method: "POST", headers, body: JSON.stringify({ envelope }) });
  if (!r.ok) { const d = await r.json().catch(()=>({})); throw new Error(`IPFS proxy upload failed (${r.status}): ${d.error || "unknown"}`); }
  const d = await r.json();
  return { cid: d.cid, mode: d.mode || "pinata-proxy", url: `https://gateway.pinata.cloud/ipfs/${d.cid}` };
}

export async function fetchFromIPFS(cid) {
  const errors = [];
  if (PROXY) {
    try { const r = await fetch(`${PROXY}/fetch/${encodeURIComponent(cid)}`); if (r.ok) return await r.json(); errors.push(`proxy ${r.status}`); }
    catch (e) { errors.push("proxy: " + e.message); }
  }
  // Public gateway read fallback - reading public content needs no credentials.
  try { const r = await fetch(`https://gateway.pinata.cloud/ipfs/${encodeURIComponent(cid)}`); if (r.ok) return await r.json(); errors.push(`gateway ${r.status}`); }
  catch (e) { errors.push("gateway: " + e.message); }
  throw new Error("IPFS retrieval failed (" + errors.join(", ") + ")");
}
