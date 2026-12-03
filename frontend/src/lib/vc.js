import { ethers } from "ethers";
// W3C Verifiable Credentials DATA MODEL with an EIP-191 (personal_sign) proof over canonical JSON.
// LIMITATION (explicit): EIP-191 is NOT a registered W3C Data Integrity proof suite and this is
// NOT a VC-JWT. This is a partial implementation: VC data model + verifiable wallet signature +
// on-chain issuer authorisation and revocation status (contract: issueCredential / credentialStatus).
// A TRUSTED verification credential can only be issued by an authorised verifier:
//  - issuer DID != subject DID (self-issuance is rejected by verifyVC)
//  - on-chain, issueCredential() requires a verifier wallet and a Verified subject.
function sortObj(o) { if (Array.isArray(o)) return o.map(sortObj); if (o && typeof o === "object") return Object.fromEntries(Object.keys(o).sort().map(k => [k, sortObj(o[k])])); return o; }
export function canonical(vc) { const { proof, ...rest } = vc; return JSON.stringify(sortObj(rest)); }
export function vcHash(vc) { return ethers.keccak256(ethers.toUtf8Bytes(canonical(vc))); }

export function createVerificationVC({ issuerDid, subjectDid, subjectName, ipfsCid, credentialId }) {
  if (issuerDid === subjectDid) throw new Error("Issuer and subject must differ: self-issued verification credentials are not trusted.");
  const now = new Date(); const exp = new Date(now); exp.setFullYear(exp.getFullYear() + 1);
  return { "@context": ["https://www.w3.org/2018/credentials/v1"], id: credentialId || `urn:uuid:${crypto.randomUUID ? crypto.randomUUID() : Date.now()}`,
    type: ["VerifiableCredential", "IdentityVerificationCredential"], issuer: issuerDid, issuanceDate: now.toISOString(), expirationDate: exp.toISOString(),
    credentialSubject: { id: subjectDid, name: subjectName, verificationStatus: "Verified", ipfsCid },
    credentialStatus: { type: "OnChainRevocationCheck", note: "Check credentialStatus(vcHash) on the IdentityVerification contract: 0=Unknown, 1=Active, 2=Revoked" } };
}
export async function signVC(vc, signer) {
  const signature = await signer.signMessage(canonical(vc));
  return { ...vc, proof: { type: "Eip191Signature2024 (non-standard proof - see limitations)", created: new Date().toISOString(), verificationMethod: `${vc.issuer}#controller`, proofPurpose: "assertionMethod", proofValue: signature } };
}
export function verifyVC(vc, { expectedIssuer = null } = {}) {
  const checks = {};
  checks.hasProof = Boolean(vc?.proof?.proofValue);
  checks.notExpired = vc?.expirationDate ? new Date(vc.expirationDate) > new Date() : false;
  checks.notSelfIssued = vc?.issuer && vc?.credentialSubject?.id && vc.issuer !== vc.credentialSubject.id;
  let recovered = null;
  try { recovered = vc?.proof?.proofValue ? ethers.verifyMessage(canonical(vc), vc.proof.proofValue) : null; } catch { recovered = null; }
  checks.signatureMatchesIssuer = Boolean(recovered) && recovered.toLowerCase() === String(vc.issuer).replace(/^did:ethr:(0x[0-9a-f]+:)?/, "").toLowerCase();
  if (expectedIssuer) checks.expectedIssuer = vc.issuer === expectedIssuer;
  return { valid: Object.values(checks).every(Boolean), checks, recovered };
}
/// On-chain status check - pass a read contract. Returns {status, issuer, subject} or null without a contract.
export async function checkCredentialOnChain(vc, readContractInstance) {
  if (!readContractInstance) return null;
  const h = vcHash(vc); const c = await readContractInstance.getCredential(h);
  return { vcHash: h, status: ["Unknown", "Active", "Revoked"][Number(c.status)], issuer: c.issuer, subject: c.subject };
}
