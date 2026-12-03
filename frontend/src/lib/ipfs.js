// IPFS upload order: 1) your own proxy (VITE_IPFS_PROXY_URL) - JWT stays SERVER-side, recommended.
// 2) Pinata direct (VITE_PINATA_JWT) - WARNING: any key in a Vite frontend is visible in the bundle; use a scoped, restricted key only.
// 3) Demo mode - real SHA-256 hash, simulated CID. Nothing is uploaded.
export async function sha256Hex(text) { const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)); return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join(""); }
export async function uploadToIPFS(obj, filename = "identity.json") {
  const payload = JSON.stringify(obj); const hash = await sha256Hex(payload);
  const proxy = import.meta.env.VITE_IPFS_PROXY_URL;
  if (proxy) {
    const r = await fetch(`${proxy.replace(/\/$/,"")}/pin`, { method:"POST", headers:{ "Content-Type":"application/json" }, body: JSON.stringify({ json: obj, filename }) });
    if (!r.ok) throw new Error("IPFS proxy upload failed: " + r.status);
    const d = await r.json(); return { cid: d.cid, url: `https://gateway.pinata.cloud/ipfs/${d.cid}`, mode: "pinata-proxy", hash };
  }
  const jwt = import.meta.env.VITE_PINATA_JWT;
  if (jwt) {
    const form = new FormData(); form.append("file", new Blob([payload], { type:"application/json" }), filename);
    const r = await fetch("https://api.pinata.cloud/pinning/pinFileToIPFS", { method:"POST", headers:{ Authorization:`Bearer ${jwt}` }, body: form });
    if (!r.ok) throw new Error("Pinata upload failed: " + r.status);
    const d = await r.json(); return { cid: d.IpfsHash, url: `https://gateway.pinata.cloud/ipfs/${d.IpfsHash}`, mode: "pinata-direct", hash };
  }
  return { cid: `bafy-demo-${hash.slice(0,32)}`, url: null, mode: "demo", hash };
}
