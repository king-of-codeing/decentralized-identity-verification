// Minimal Pinata proxy: PINATA_JWT lives ONLY in this server's environment.
// Run: PINATA_JWT=xxx node server/ipfs-server.js   (port 8787)
const http = require("http");
const PORT = process.env.PORT || 8787;
const server = http.createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", process.env.CORS_ORIGIN || "http://localhost:5173");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Access-Control-Allow-Methods", "POST,GET,OPTIONS");
  if (req.method === "OPTIONS") return res.writeHead(204).end();
  if (req.method === "GET" && req.url === "/health") { res.writeHead(200, {"Content-Type":"application/json"}); return res.end(JSON.stringify({ ok:true, pinataConfigured: Boolean(process.env.PINATA_JWT) })); }
  if (req.method === "POST" && req.url === "/pin") {
    if (!process.env.PINATA_JWT) { res.writeHead(503, {"Content-Type":"application/json"}); return res.end(JSON.stringify({ error: "PINATA_JWT not configured on server" })); }
    let body = ""; req.on("data", c => body += c); req.on("end", async () => {
      try {
        const { json } = JSON.parse(body);
        const r = await fetch("https://api.pinata.cloud/pinning/pinJSONToIPFS", { method:"POST", headers:{ Authorization:`Bearer ${process.env.PINATA_JWT}`, "Content-Type":"application/json" }, body: JSON.stringify({ pinataContent: json }) });
        const d = await r.json(); if (!r.ok) throw new Error(d.error?.reason || r.status);
        res.writeHead(200, {"Content-Type":"application/json"}); res.end(JSON.stringify({ cid: d.IpfsHash }));
      } catch (e) { res.writeHead(502, {"Content-Type":"application/json"}); res.end(JSON.stringify({ error: String(e.message || e) })); }
    }); return;
  }
  res.writeHead(404).end();
});
server.listen(PORT, () => console.log(`IPFS proxy on :${PORT} (pinataConfigured=${Boolean(process.env.PINATA_JWT)})`));
