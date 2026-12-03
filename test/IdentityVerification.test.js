const { expect } = require("chai");
const { ethers } = require("hardhat");
const H = (s) => ethers.keccak256(ethers.toUtf8Bytes(s));
async function deploy() { const C = await ethers.getContractFactory("IdentityVerification"); return C.deploy(); }

describe("IdentityVerification v2", function () {
  it("registers as Pending and emits event", async () => {
    const [, user] = await ethers.getSigners(); const c = await deploy();
    await expect(c.connect(user).registerIdentity("cid1", H("p"))).to.emit(c, "IdentityRegistered");
    expect((await c.getIdentity(user.address)).status).to.equal(1n);
  });
  it("verifier verifies; status + history recorded", async () => {
    const [, user] = await ethers.getSigners(); const c = await deploy();
    await c.connect(user).registerIdentity("cid1", H("p"));
    await c.verifyIdentity(user.address, "KYC approved");
    expect(await c.isVerified(user.address)).to.equal(true);
    expect(await c.getHistoryLength(user.address)).to.equal(2n);
  });
  it("non-verifier cannot verify or revoke", async () => {
    const [, user, stranger] = await ethers.getSigners(); const c = await deploy();
    await c.connect(user).registerIdentity("cid1", H("p"));
    await expect(c.connect(stranger).verifyIdentity(user.address, "x")).to.be.revertedWith("Not a verifier");
    await expect(c.connect(stranger).revokeIdentity(user.address, "x")).to.be.revertedWith("Not a verifier");
  });
  it("owner can add a verifier, who can then verify", async () => {
    const [, user, v] = await ethers.getSigners(); const c = await deploy();
    await c.addVerifier(v.address);
    await c.connect(user).registerIdentity("cid1", H("p"));
    await c.connect(v).verifyIdentity(user.address, "ok");
    expect(await c.isVerified(user.address)).to.equal(true);
  });
  it("removed verifier loses access; non-owner cannot add verifiers", async () => {
    const [, user, v] = await ethers.getSigners(); const c = await deploy();
    await expect(c.connect(user).addVerifier(v.address)).to.be.revertedWith("Only owner");
    await c.addVerifier(v.address); await c.removeVerifier(v.address);
    await c.connect(user).registerIdentity("cid1", H("p"));
    await expect(c.connect(v).verifyIdentity(user.address, "x")).to.be.revertedWith("Not a verifier");
  });
  it("revoke sets Revoked with reason in history", async () => {
    const [, user] = await ethers.getSigners(); const c = await deploy();
    await c.connect(user).registerIdentity("cid1", H("p"));
    await c.verifyIdentity(user.address, "ok"); await c.revokeIdentity(user.address, "Document expired");
    const idn = await c.getIdentity(user.address); expect(idn.status).to.equal(3n);
    const h = await c.getHistory(user.address); expect(h[2].note).to.equal("Document expired");
  });
  it("verified identity cannot re-register; update resets to Pending", async () => {
    const [, user] = await ethers.getSigners(); const c = await deploy();
    await c.connect(user).registerIdentity("cid1", H("p")); await c.verifyIdentity(user.address, "ok");
    await expect(c.connect(user).registerIdentity("cid2", H("q"))).to.be.revertedWith("Already verified; use updateIdentity");
    await c.connect(user).updateIdentity("cid2", H("q"));
    const idn = await c.getIdentity(user.address); expect(idn.status).to.equal(1n); expect(idn.ipfsCid).to.equal("cid2");
  });
  it("anchors a credential hash once", async () => {
    const [, user] = await ethers.getSigners(); const c = await deploy();
    await c.connect(user).registerIdentity("cid1", H("p"));
    const vc = H("vc-json");
    await expect(c.connect(user).anchorCredential(vc)).to.emit(c, "CredentialAnchored");
    expect(await c.isCredentialAnchored(vc)).to.equal(true);
    await expect(c.connect(user).anchorCredential(vc)).to.be.revertedWith("Already anchored");
  });
  it("DID, pagination and empty-CID guard", async () => {
    const [, u1, u2] = await ethers.getSigners(); const c = await deploy();
    await expect(c.connect(u1).registerIdentity("", H("p"))).to.be.revertedWith("IPFS CID required");
    await c.connect(u1).registerIdentity("c1", H("p")); await c.connect(u2).registerIdentity("c2", H("p"));
    expect(await c.totalUsers()).to.equal(2n);
    expect((await c.getRegisteredUsers(0, 1))[0]).to.equal(u1.address);
    expect(await c.didOf(u1.address)).to.equal("did:ethr:" + u1.address.toLowerCase());
  });
});
