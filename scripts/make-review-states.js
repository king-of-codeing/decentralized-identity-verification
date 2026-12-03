// Creates two real Sepolia identities for design-review screenshots:
//  (1) a Pending identity (registered only), (2) a Verified identity whose encrypted
//      profile was produced with the app's own crypto lib, key saved for browser import.
const hre = require("hardhat");
const fs = require("fs");
const PROXY = "https://decentralized-identity-ipfs-proxy.onrender.com";
async function main() {
  const ethers = hre.ethers;
  const dep = require("../deployments/sepolia.json");
  const [owner] = await ethers.getSigners();
  const c = await ethers.getContractAt("IdentityVerification", dep.address, owner);
  const H = (s) => ethers.keccak256(ethers.toUtf8Bytes(s));
  const CID = "QmU4RH9Amj81LMxqL4XFhx5z7fr9Jao9Vv3zkVoYQfzZqw";
  const fund = async (w) => { const tx = await owner.sendTransaction({ to: w.address, value: ethers.parseEther("0.01") }); await tx.wait(); };

  const pending = ethers.Wallet.createRandom().connect(ethers.provider);
  await fund(pending);
  await (await c.connect(pending).registerIdentity(CID, H("pending-review"))).wait();
  console.log("pending:", pending.address);

  const cryptoLib = await import("../frontend/src/lib/crypto.js");
  const { didForAddress } = await import("../frontend/src/lib/did.js");
  const user = ethers.Wallet.createRandom().connect(ethers.provider);
  await fund(user);
  const keyRaw = await cryptoLib.generateKey();
  const did = didForAddress(user.address, 11155111);
  const payload = { name: "Asha Kumar", email: "asha@example.com", country: "India", docType: "Passport", docHash: "0x" + (await cryptoLib.sha256Hex("Z4829104")), wallet: user.address, createdAt: new Date().toISOString() };
  const env = await cryptoLib.encryptPayload(payload, did);
  const ts = Date.now();
  const sig = await user.signMessage(`decentralized-identity-ipfs-pin:${ts}`);
  const r = await fetch(`${PROXY}/pin`, { method: "POST", headers: { "Content-Type": "application/json", "x-wallet-address": user.address, "x-wallet-signature": sig, "x-wallet-timestamp": String(ts) }, body: JSON.stringify({ envelope: env }) });
  const d = await r.json();
  if (!r.ok || !d.cid) throw new Error("proxy upload failed: " + JSON.stringify(d));
  const metadataHash = "0x" + (await cryptoLib.sha256Hex(env.ciphertext));
  await (await c.connect(user).registerIdentity(d.cid, metadataHash)).wait();
  await (await c.verifyIdentity(user.address, "KYC approved")).wait();
  fs.writeFileSync("/tmp/full-profile.json", JSON.stringify({ address: user.address, keyRaw, cid: d.cid }, null, 2));
  fs.writeFileSync("/tmp/pending.json", JSON.stringify({ address: pending.address }, null, 2));
  console.log("full profile:", user.address, "cid:", d.cid);
}
main().catch(e => { console.error(e); process.exitCode = 1; });
