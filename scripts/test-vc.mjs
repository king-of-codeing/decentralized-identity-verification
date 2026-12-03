// VC tests: verifier-issued (trusted), self-issued (rejected), tamper, expiry, DID formats.
import { ethers } from "../frontend/node_modules/ethers/lib.esm/index.js";
import { createVerificationVC, signVC, verifyVC, vcHash } from "../frontend/src/lib/vc.js";
import { didForAddress, parseDID, didDocument } from "../frontend/src/lib/did.js";
let fails = 0; const check = (n, c) => { console.log((c ? "PASS" : "FAIL") + " - " + n); if (!c) fails++; };

const verifier = ethers.Wallet.createRandom(), user = ethers.Wallet.createRandom();
const vDid = didForAddress(verifier.address, 11155111), uDid = didForAddress(user.address, 11155111);
check("Sepolia DID format did:ethr:0xaa36a7:0x…", vDid.startsWith("did:ethr:0xaa36a7:0x"));
check("mainnet DID has no chain segment", didForAddress(user.address, 1) === "did:ethr:" + user.address.toLowerCase());
check("parseDID round-trips Sepolia", parseDID(vDid)?.chainId === 11155111 && parseDID(vDid)?.address === verifier.address.toLowerCase());
check("DID document uses the correct chain in blockchainAccountId", didDocument(user.address, 11155111).verificationMethod[0].blockchainAccountId === `eip155:11155111:${user.address}`);

let selfThrew = false; try { createVerificationVC({ issuerDid: uDid, subjectDid: uDid, subjectName: "Self", ipfsCid: "cid" }); } catch { selfThrew = true; }
check("self-issued verification credential is refused at creation", selfThrew);

const vc = createVerificationVC({ issuerDid: vDid, subjectDid: uDid, subjectName: "Test User", ipfsCid: "bafy-test" });
const signed = await signVC(vc, verifier);
const r = verifyVC(signed);
check("verifier-signed credential verifies", r.valid && r.recovered.toLowerCase() === verifier.address.toLowerCase());
check("vcHash is a bytes32", /^0x[0-9a-f]{64}$/.test(vcHash(signed)));

const tampered = { ...signed, credentialSubject: { ...signed.credentialSubject, verificationStatus: "Verified", name: "Mallory" } };
check("tampered credential fails verification", !verifyVC(tampered).valid);

const userSigned = await signVC(createVerificationVC({ issuerDid: vDid, subjectDid: uDid, subjectName: "X", ipfsCid: "c" }), user);
check("credential signed by the SUBJECT (not issuer) fails", !verifyVC(userSigned).valid);

const expiredBase = createVerificationVC({ issuerDid: vDid, subjectDid: uDid, subjectName: "Old", ipfsCid: "c" });
expiredBase.expirationDate = new Date(Date.now() - 86400000).toISOString();
const expired = await signVC(expiredBase, verifier);
check("expired credential fails verification", !verifyVC(expired).valid && verifyVC(expired).checks.notExpired === false);

console.log(fails === 0 ? "ALL VC/DID TESTS PASSED" : `${fails} FAILURES`);
process.exit(fails ? 1 : 0);
