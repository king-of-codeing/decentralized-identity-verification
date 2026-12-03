const { expect } = require("chai");
const { ethers } = require("hardhat");
const H = (s) => ethers.keccak256(ethers.toUtf8Bytes(s));
const CID = "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi";
async function deploy() { const C = await ethers.getContractFactory("IdentityVerification"); return C.deploy(); }
async function registered(c, user) { await c.connect(user).registerIdentity(CID, H("p")); }

describe("IdentityVerification v3", function () {
  it("registers as Pending and emits event", async () => {
    const [, user] = await ethers.getSigners(); const c = await deploy();
    await expect(c.connect(user).registerIdentity(CID, H("p"))).to.emit(c, "IdentityRegistered");
    expect((await c.getIdentity(user.address)).status).to.equal(1n);
  });
  it("rejects invalid CIDs (too short, whitespace)", async () => {
    const [, user] = await ethers.getSigners(); const c = await deploy();
    await expect(c.connect(user).registerIdentity("short", H("p"))).to.be.revertedWith("Invalid IPFS CID length");
    await expect(c.connect(user).registerIdentity("bafy has space init", H("p"))).to.be.revertedWith("Invalid IPFS CID characters");
    await expect(c.connect(user).updateIdentity("short", H("p"))).to.be.revertedWith("Invalid IPFS CID length");
  });
  it("verifier verifies a Pending identity", async () => {
    const [, user] = await ethers.getSigners(); const c = await deploy();
    await registered(c, user); await c.verifyIdentity(user.address, "KYC approved");
    expect(await c.isVerified(user.address)).to.equal(true);
    expect(await c.getHistoryLength(user.address)).to.equal(2n);
  });
  it("rejects repeated verification of an already Verified identity", async () => {
    const [, user] = await ethers.getSigners(); const c = await deploy();
    await registered(c, user); await c.verifyIdentity(user.address, "ok");
    await expect(c.verifyIdentity(user.address, "again")).to.be.revertedWith("Identity not pending");
  });
  it("rejects revocation of a non-Verified (Pending) identity", async () => {
    const [, user] = await ethers.getSigners(); const c = await deploy();
    await registered(c, user);
    await expect(c.revokeIdentity(user.address, "too early")).to.be.revertedWith("Identity not verified");
  });
  it("revokes a Verified identity with reason in history", async () => {
    const [, user] = await ethers.getSigners(); const c = await deploy();
    await registered(c, user); await c.verifyIdentity(user.address, "ok"); await c.revokeIdentity(user.address, "Document expired");
    expect((await c.getIdentity(user.address)).status).to.equal(3n);
    expect((await c.getHistory(user.address))[2].note).to.equal("Document expired");
  });
  it("unauthorized: non-verifier cannot verify or revoke", async () => {
    const [, user, stranger] = await ethers.getSigners(); const c = await deploy();
    await registered(c, user); await c.verifyIdentity(user.address, "ok");
    const u2 = (await ethers.getSigners())[3]; await registered(c, u2);
    await expect(c.connect(stranger).verifyIdentity(u2.address, "x")).to.be.revertedWith("Not a verifier");
    await expect(c.connect(stranger).revokeIdentity(user.address, "x")).to.be.revertedWith("Not a verifier");
  });
  it("zero-address verifier add/remove rejected", async () => {
    const c = await deploy();
    await expect(c.addVerifier(ethers.ZeroAddress)).to.be.revertedWith("Zero address");
    await expect(c.removeVerifier(ethers.ZeroAddress)).to.be.revertedWith("Zero address");
  });
  it("owner-added verifier can verify; removed verifier cannot; non-owner cannot add", async () => {
    const [, user, v] = await ethers.getSigners(); const c = await deploy();
    await expect(c.connect(user).addVerifier(v.address)).to.be.revertedWith("Only owner");
    await c.addVerifier(v.address); await registered(c, user);
    await c.connect(v).verifyIdentity(user.address, "ok"); expect(await c.isVerified(user.address)).to.equal(true);
    await c.removeVerifier(v.address);
    const u2 = (await ethers.getSigners())[4]; await registered(c, u2);
    await expect(c.connect(v).verifyIdentity(u2.address, "x")).to.be.revertedWith("Not a verifier");
  });
  it("verified identity cannot re-register; update resets Verified -> Pending", async () => {
    const [, user] = await ethers.getSigners(); const c = await deploy();
    await registered(c, user); await c.verifyIdentity(user.address, "ok");
    await expect(c.connect(user).registerIdentity(CID, H("q"))).to.be.revertedWith("Already verified; use updateIdentity");
    await c.connect(user).updateIdentity("bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdj", H("q"));
    const idn = await c.getIdentity(user.address); expect(idn.status).to.equal(1n);
  });
  it("history pagination returns slices and total", async () => {
    const [, user] = await ethers.getSigners(); const c = await deploy();
    await registered(c, user); await c.verifyIdentity(user.address, "ok"); await c.revokeIdentity(user.address, "r");
    const [page, total] = await c.getHistoryPaginated(user.address, 1, 1);
    expect(total).to.equal(3n); expect(page.length).to.equal(1); expect(page[0].note).to.equal("ok");
    const [empty, t2] = await c.getHistoryPaginated(user.address, 99, 10);
    expect(empty.length).to.equal(0); expect(t2).to.equal(3n);
  });
  it("credential issuance: only verifier, only for Verified subject", async () => {
    const [, user, stranger] = await ethers.getSigners(); const c = await deploy();
    await registered(c, user);
    await expect(c.issueCredential(user.address, H("vc"))).to.be.revertedWith("Subject not verified");
    await c.verifyIdentity(user.address, "ok");
    await expect(c.connect(stranger).issueCredential(user.address, H("vc"))).to.be.revertedWith("Not a verifier");
    await expect(c.issueCredential(user.address, H("vc"))).to.emit(c, "CredentialIssued");
    expect(await c.credentialStatus(H("vc"))).to.equal(1n); // Active
    await expect(c.issueCredential(user.address, H("vc"))).to.be.revertedWith("Credential already exists");
  });
  it("credential revocation: issuer can revoke, stranger cannot", async () => {
    const [, user, stranger] = await ethers.getSigners(); const c = await deploy();
    await registered(c, user); await c.verifyIdentity(user.address, "ok"); await c.issueCredential(user.address, H("vc"));
    await expect(c.connect(stranger).revokeCredential(H("vc"))).to.be.revertedWith("Not authorised to revoke");
    await c.revokeCredential(H("vc")); expect(await c.credentialStatus(H("vc"))).to.equal(2n); // Revoked
    await expect(c.revokeCredential(H("vc"))).to.be.revertedWith("Credential not active");
  });
  it("DID includes the local chain id (not hardcoded mainnet)", async () => {
    const [, user] = await ethers.getSigners(); const c = await deploy();
    const did = await c.didOf(user.address);
    expect(did).to.equal("did:ethr:0x7a69:" + user.address.toLowerCase()); // Hardhat chain 31337 = 0x7a69
  });
  it("registered users pagination", async () => {
    const [, u1, u2] = await ethers.getSigners(); const c = await deploy();
    await registered(c, u1); await registered(c, u2);
    expect(await c.totalUsers()).to.equal(2n);
    expect((await c.getRegisteredUsers(0, 1))[0]).to.equal(u1.address);
  });
});
