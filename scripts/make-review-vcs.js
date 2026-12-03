// Creates REAL Sepolia credentials for design review screenshots:
// one Active (trusted), one Revoked, one never-issued (Unknown). Saves the VC JSONs.
const hre = require("hardhat");
const fs = require("fs");
async function main() {
  const { createVerificationVC, signVC } = await import("../frontend/src/lib/vc.js");
  const { didForAddress } = await import("../frontend/src/lib/did.js");
  const ethers = hre.ethers;
  const dep = require("../deployments/sepolia.json");
  const [owner] = await ethers.getSigners();
  const provider = ethers.provider;
  const c = await ethers.getContractAt("IdentityVerification", dep.address, owner);
  const user = ethers.Wallet.createRandom().connect(provider);
  const verifier = ethers.Wallet.createRandom().connect(provider);
  for (const w of [user, verifier]) { const tx = await owner.sendTransaction({ to: w.address, value: ethers.parseEther("0.01") }); await tx.wait(); }
  const eventually = async (fn, tries = 12) => { for (let i = 0; i < tries; i++) { if (await fn()) return true; await new Promise(r => setTimeout(r, 3000)); } return false; };
  await (await c.addVerifier(verifier.address)).wait();
  await eventually(async () => c.verifiers(verifier.address));
  const H = (s) => ethers.keccak256(ethers.toUtf8Bytes(s));
  const CID = "QmU4RH9Amj81LMxqL4XFhx5z7fr9Jao9Vv3zkVoYQfzZqw";
  await (await c.connect(user).registerIdentity(CID, H("review-user"))).wait();
  await (await c.connect(verifier).verifyIdentity(user.address, "Review verification")).wait();
  const mk = (tag) => createVerificationVC({ issuerDid: didForAddress(verifier.address, 11155111), subjectDid: didForAddress(user.address, 11155111), subjectAddress: user.address, claims: { verificationLevel: "full", reviewTag: tag } });
  const { vcHash } = await import("../frontend/src/lib/vc.js");
  const active = await signVC(mk("active"), verifier);
  await (await c.connect(verifier).issueCredential(user.address, vcHash(active))).wait();
  const revoked = await signVC(mk("revoked"), verifier);
  await (await c.connect(verifier).issueCredential(user.address, vcHash(revoked))).wait();
  await (await c.connect(verifier).revokeCredential(vcHash(revoked))).wait();
  const stranger = ethers.Wallet.createRandom().connect(provider);
  const unknown = await signVC(createVerificationVC({ issuerDid: didForAddress(stranger.address, 11155111), subjectDid: didForAddress(user.address, 11155111), subjectAddress: user.address, claims: { verificationLevel: "full" } }), stranger);
  fs.writeFileSync("/tmp/review-vcs.json", JSON.stringify({ active, revoked, unknown, userAddress: user.address }, null, 2));
  console.log("saved /tmp/review-vcs.json | review user:", user.address);
}
main().catch(e => { console.error(e); process.exitCode = 1; });
