// IPFS via the server-side proxy ONLY. No Pinata credential exists in the frontend -
// there is deliberately no direct-Pinata code path and no frontend Pinata credential.
// Upload: POST {proxy}/pin  with an ENCRYPTED envelope (see crypto.js).
// Retrieval: GET {proxy}/fetch/:cid, or a public IPFS gateway (read-only, no credentials needed to read).
const PROXY = (import.meta.env.VITE_IPFS_PROXY_URL || "").replace(/\/$/, "");
export function proxyConfigured() { return Boolean(PROXY); }

export async function uploadEncryptedEnvelope(envelope) {
  if (!PROXY) return { cid: null, mode: "local-only", note: "No IPFS proxy configured: envelope kept locally (ciphertext only). Configure VITE_IPFS_PROXY_URL for real IPFS." };
  const headers = { "Content-Type": "application/json" };
  // Optional shared app token for the proxy. It is NOT a Pinata credential (Pinata stays
  // server-side) and NOT secure user authentication: this value is baked into the frontend
  // bundle and publicly extractable by anyone. It is only a lightweight quota/abuse token;
  // the proxy's rate limits, quotas and validation are the actual controls.
  if (import.meta.env.VITE_IPFS_PROXY_KEY) headers["x-api-key"] = import.meta.env.VITE_IPFS_PROXY_KEY;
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
