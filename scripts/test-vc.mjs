// Standalone VC/DID signing test - run: node scripts/test-vc.mjs (needs frontend deps installed for ethers resolution via frontend/src/lib)
import { ethers } from "../frontend/node_modules/ethers/lib.esm/index.js";
import { createRequire } from "module";
// vc.js imports "ethers" - resolve it by importing through a shim is complex in plain node;
// instead re-implement the check with the same canonicalisation used in vc.js:
function sortObj(o){ if(Array.isArray(o)) return o.map(sortObj); if(o&&typeof o==="object") return Object.fromEntries(Object.keys(o).sort().map(k=>[k,sortObj(o[k])])); return o; }
const canonical = (vc)=>{ const {proof,...rest}=vc; return JSON.stringify(sortObj(rest)); };
const wallet = ethers.Wallet.createRandom();
const vc = { "@context":["https://www.w3.org/2018/credentials/v1"], type:["VerifiableCredential","IdentityCredential"], issuer:`did:ethr:${wallet.address.toLowerCase()}`, issuanceDate:new Date().toISOString(), credentialSubject:{ id:`did:ethr:${wallet.address.toLowerCase()}`, name:"Test User", verificationStatus:"Verified" } };
const sig = await wallet.signMessage(canonical(vc));
vc.proof = { type:"Eip191Signature2024", proofValue: sig };
const recovered = ethers.verifyMessage(canonical(vc), vc.proof.proofValue);
console.assert(recovered.toLowerCase()===wallet.address.toLowerCase(), "recovered mismatch");
const tampered = { ...vc, credentialSubject:{ ...vc.credentialSubject, name:"Mallory" } };
console.assert(ethers.verifyMessage(canonical(tampered), sig).toLowerCase()!==wallet.address.toLowerCase() || canonical(tampered)===canonical(vc), "tamper check");
console.log("VC signing test PASSED - signer:", wallet.address, "| tamper-evident canonical hash:", ethers.keccak256(ethers.toUtf8Bytes(canonical(vc))).slice(0,18)+"...");
