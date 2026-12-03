// Credential TRUST tests against a real (local Hardhat) contract deployment.
// Run: npx hardhat run scripts/test-vc-trust.js
// Covers: Active = trusted, Unknown, Revoked, issuer mismatch, subject mismatch,
// and signature-valid vs trusted distinction.
const hre = require("hardhat");
let fails = 0; const check = (n, c) => { console.log((c ? "PASS" : "FAIL") + " - " + n); if (!c) fails++; };
const CID = "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi";
async function main() {
  const { createVerificationVC, signVC, vcHash, verifyCredentialTrust } = await import("../frontend/src/lib/vc.js");
  const { didForAddress } = await import("../frontend/src/lib/did.js");
  const ethers = hre.ethers;
  const [verifier, user, verifier2, stranger] = await ethers.getSigners();
  const chainId = Number((await ethers.provider.getNetwork()).chainId);
  const C = await ethers.getContractFactory("IdentityVerification"); const c = await C.deploy();
  const H = (s) => ethers.keccak256(ethers.toUtf8Bytes(s));
  const vDid = didForAddress(verifier.address, chainId), uDid = didForAddress(user.address, chainId);
  async function makeVerified(addr) { const s = await ethers.getSigner(addr); await c.connect(s).registerIdentity(CID, H("p" + addr)); await c.verifyIdentity(addr, "ok"); }
  await makeVerified(user.address);

  // 1. Active credential -> trusted
  const vc1 = await signVC(createVerificationVC({ issuerDid: vDid, subjectDid: uDid, subjectName: "User", ipfsCid: CID }), verifier);
  await c.issueCredential(user.address, vcHash(vc1));
  const r1 = await verifyCredentialTrust(vc1, c);
  check("Active credential: signature valid AND trusted", r1.signatureValid && r1.trusted && r1.onChain.status === "Active");

  // 2. Unknown credential (never issued on-chain) -> signature valid, NOT trusted
  const vc2 = await signVC(createVerificationVC({ issuerDid: vDid, subjectDid: uDid, subjectName: "User", ipfsCid: CID }), verifier);
  const r2 = await verifyCredentialTrust(vc2, c);
  check("Unknown credential: signature valid but NOT trusted", r2.signatureValid && !r2.trusted && r2.onChain.status === "Unknown");

  // 3. Revoked credential -> NOT trusted
  await c.issueCredential(user.address, vcHash(vc2)); await c.revokeCredential(vcHash(vc2));
  const r3 = await verifyCredentialTrust(vc2, c);
  check("Revoked credential: NOT trusted", !r3.trusted && r3.onChain.status === "Revoked");

  // 4. Issuer mismatch: VC signed/claimed by verifier, but recorded on-chain by verifier2
  await c.addVerifier(verifier2.address);
  const vc4 = await signVC(createVerificationVC({ issuerDid: vDid, subjectDid: uDid, subjectName: "User", ipfsCid: CID }), verifier);
  await c.connect(verifier2).issueCredential(user.address, vcHash(vc4));
  const r4 = await verifyCredentialTrust(vc4, c);
  check("Issuer mismatch (on-chain issuer != signer): signature valid but NOT trusted", r4.signatureValid && !r4.trusted && r4.checks.onChainIssuerMatchesRecovered === false);

  // 5. Subject mismatch: VC names stranger as subject, recorded on-chain for user
  const vc5 = await signVC(createVerificationVC({ issuerDid: vDid, subjectDid: didForAddress(stranger.address, chainId), subjectName: "Other", ipfsCid: CID }), verifier);
  await c.issueCredential(user.address, vcHash(vc5));
  const r5 = await verifyCredentialTrust(vc5, c);
  check("Subject mismatch (on-chain subject != VC subject): NOT trusted", !r5.trusted && r5.checks.onChainSubjectMatchesCredential === false);

  // 6. No contract -> cannot establish trust
  const r6 = await verifyCredentialTrust(vc1, null);
  check("Without a contract: signature valid, trust NOT established", r6.signatureValid && !r6.trusted);

  console.log(fails === 0 ? "ALL CREDENTIAL-TRUST TESTS PASSED" : `${fails} FAILURES`);
  if (fails) process.exitCode = 1;
}
main().catch(e => { console.error(e); process.exitCode = 1; });
