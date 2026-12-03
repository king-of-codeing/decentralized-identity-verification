import { ethers } from "ethers";
// Verifiable Credential signed with the wallet (EIP-191 personal_sign).
// NOTE: production systems should use a formal proof suite (e.g. EcdsaSecp256k1Signature2019 / Data Integrity);
// this implements a real, verifiable wallet signature over the canonical credential, anchored on-chain by hash.
function sortObj(o) { if (Array.isArray(o)) return o.map(sortObj); if (o && typeof o === "object") return Object.fromEntries(Object.keys(o).sort().map(k => [k, sortObj(o[k])])); return o; }
export function canonical(vc) { const { proof, ...rest } = vc; return JSON.stringify(sortObj(rest)); }
export function vcHash(vc) { return ethers.keccak256(ethers.toUtf8Bytes(canonical(vc))); }
export function createVC({ issuerDid, subjectDid, name, status, ipfsCid }) {
  const now = new Date(); const exp = new Date(now); exp.setFullYear(exp.getFullYear() + 1);
  return { "@context": ["https://www.w3.org/2018/credentials/v1"], id: `urn:uuid:${crypto.randomUUID ? crypto.randomUUID() : Date.now()}`,
    type: ["VerifiableCredential", "IdentityCredential"], issuer: issuerDid, issuanceDate: now.toISOString(), expirationDate: exp.toISOString(),
    credentialSubject: { id: subjectDid, name, verificationStatus: status, ipfsCid } };
}
export async function signVC(vc, signer) {
  const signature = await signer.signMessage(canonical(vc));
  return { ...vc, proof: { type: "Eip191Signature2024", created: new Date().toISOString(), verificationMethod: `${vc.issuer}#controller`, proofPurpose: "assertionMethod", proofValue: signature } };
}
export function verifyVC(vc) {
  if (!vc.proof?.proofValue) return { valid: false, reason: "No proof" };
  try { const recovered = ethers.verifyMessage(canonical(vc), vc.proof.proofValue);
    const issuerAddr = vc.issuer.replace("did:ethr:", "");
    const valid = recovered.toLowerCase() === issuerAddr.toLowerCase();
    return { valid, recovered, reason: valid ? "Signature matches issuer DID" : "Signer does not match issuer DID" };
  } catch (e) { return { valid: false, reason: e.message }; }
}
export function isExpired(vc) { return vc.expirationDate ? new Date(vc.expirationDate) < new Date() : false; }
