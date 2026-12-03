// Phase 5 end-to-end test against the LIVE Sepolia deployment.
// Run: npx hardhat run scripts/test-sepolia-e2e.js --network sepolia
// Uses the deployer (owner) from .env plus two ephemeral in-memory test
// wallets (user + verifier) funded with small amounts of test ETH.
// No keys are saved anywhere by this script.
const hre = require("hardhat");
let fails = 0;
const check = (n, c) => { console.log((c ? "PASS" : "FAIL") + " - " + n); if (!c) fails++; };
const PINATA_CID = "QmU4RH9Amj81LMxqL4XFhx5z7fr9Jao9Vv3zkVoYQfzZqw"; // real encrypted envelope pinned in Phase 1

async function main() {
  const { createVerificationVC, signVC, vcHash, verifyVC, verifyCredentialTrust } = await import("../frontend/src/lib/vc.js");
  const { didForAddress } = await import("../frontend/src/lib/did.js");
  const ethers = hre.ethers;
  const dep = require("../deployments/sepolia.json");
  const [owner] = await ethers.getSigners();
  const provider = ethers.provider;
  const c = await ethers.getContractAt("IdentityVerification", dep.address, owner);
  console.log("Contract:", dep.address, "| owner/deployer:", owner.address);

  const user = ethers.Wallet.createRandom().connect(provider);
  const verifier = ethers.Wallet.createRandom().connect(provider);
  console.log("Ephemeral user:", user.address, "\nEphemeral verifier:", verifier.address);
  for (const w of [user, verifier]) {
    const tx = await owner.sendTransaction({ to: w.address, value: ethers.parseEther("0.01") });
    await tx.wait();
  }
  const eventually = async (fn, tries = 10) => { for (let i = 0; i < tries; i++) { if (await fn()) return true; await new Promise(r => setTimeout(r, 3000)); } return false; };
  check("test wallets funded", await eventually(async () => (await provider.getBalance(user.address)) > 0n && (await provider.getBalance(verifier.address)) > 0n));

  await (await c.addVerifier(verifier.address)).wait();
  check("verifier added by owner", await eventually(async () => c.verifiers(verifier.address)));

  const H = (s) => ethers.keccak256(ethers.toUtf8Bytes(s));
  await (await c.connect(user).registerIdentity(PINATA_CID, H("sepolia-e2e-metadata"))).wait();
  let profile = await c.getIdentity(user.address);
  check("user registered (Pending)", Number(profile.status) === 1);

  await (await c.connect(verifier).verifyIdentity(user.address, "Sepolia E2E verification")).wait();
  profile = await c.getIdentity(user.address);
  check("identity verified on Sepolia", Number(profile.status) === 2);
  check("on-chain DID is Sepolia did:ethr", (await c.didOf(user.address)) === didForAddress(user.address, 11155111));

  const chainId = 11155111;
  const vc = createVerificationVC({ issuerDid: didForAddress(verifier.address, chainId), subjectDid: didForAddress(user.address, chainId), subjectAddress: user.address, claims: { verificationLevel: "full", method: "document-check" } });
  const signed = await signVC(vc, verifier);
  await (await c.connect(verifier).issueCredential(user.address, vcHash(signed))).wait();
  check("credential issued on Sepolia", Number(await c.credentialStatus(vcHash(signed))) === 1);

  const trust = await verifyCredentialTrust(signed, c);
  check("credential TRUSTED while Active (sig + on-chain issuer/subject match)", trust.trusted === true && trust.signatureValid === true);

  const page = await c.getHistoryPaginated(user.address, 0, 10);
  check("history records exist for user (" + page.out.length + ")", page.out.length >= 2 && Number(page.total) >= 2 // identity history covers register + verify; credential events are tracked via credentialStatus, not identity history);

  await (await c.connect(verifier).revokeCredential(vcHash(signed))).wait();
  check("credential status Revoked on-chain", Number(await c.credentialStatus(vcHash(signed))) === 2);
  const trustAfter = await verifyCredentialTrust(signed, c);
  const sigOnly = verifyVC(signed);
  check("revoked credential REJECTED by trust check", trustAfter.trusted === false);
  check("signature alone still valid (sig validity != trust)", sigOnly.valid === true);

  // Second wallet: registers but is never verified/issued anything
  const user2 = ethers.Wallet.createRandom().connect(provider);
  const tx2 = await owner.sendTransaction({ to: user2.address, value: ethers.parseEther("0.005") }); await tx2.wait();
  await (await c.connect(user2).registerIdentity(PINATA_CID, H("second-wallet"))).wait();
  const vc2 = createVerificationVC({ issuerDid: didForAddress(verifier.address, chainId), subjectDid: didForAddress(user2.address, chainId), subjectAddress: user2.address, claims: { verificationLevel: "full" } });
  const signed2 = await signVC(vc2, verifier);
  const trust2 = await verifyCredentialTrust(signed2, c);
  check("second wallet: never-issued credential is Unknown / not trusted", trust2.trusted === false && trust2.onChain.status === "Unknown");

  console.log(fails === 0 ? "\nALL SEPOLIA E2E CHECKS PASSED" : "\n" + fails + " CHECK(S) FAILED");
  if (fails) process.exitCode = 1;
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
