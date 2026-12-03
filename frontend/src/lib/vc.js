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

export function addressFromDID(did) {
  const m = String(did || "").match(/(0x[0-9a-fA-F]{40})\s*$/);
  return m ? m[1].toLowerCase() : null;
}

/// COMPLETE credential trust verification.
/// `signatureValid` (from verifyVC) and `trusted` are deliberately separate:
/// a perfectly signed credential is NOT trusted unless ALL of these hold:
///  - signature recovers to the credential's issuer DID address
///  - issuer != subject, not expired
///  - on-chain status is Active (Unknown and Revoked are INVALID for trust)
///  - on-chain issuer == recovered signer == credential issuer DID address
///  - on-chain subject == credential subject DID address
/// Without a contract instance the on-chain checks cannot run and trusted is false.
export async function verifyCredentialTrust(vc, readContractInstance = null) {
  const sig = verifyVC(vc);
  const signatureValid = sig.valid;
  const result = { signatureValid, trusted: false, checks: { ...sig.checks }, onChain: null, recovered: sig.recovered, reasons: [] };
  if (!signatureValid) result.reasons.push("Signature/expiry/self-issuance check failed");
  if (!readContractInstance) { result.reasons.push("No contract available: on-chain status cannot be checked, so the credential cannot be trusted"); return result; }
  const oc = await checkCredentialOnChain(vc, readContractInstance);
  result.onChain = oc;
  const issuerAddr = addressFromDID(vc?.issuer);
  const subjectAddr = addressFromDID(vc?.credentialSubject?.id);
  result.checks.onChainStatusActive = oc.status === "Active";
  result.checks.onChainIssuerMatchesRecovered = Boolean(oc.issuer) && oc.issuer.toLowerCase() === String(sig.recovered || "").toLowerCase();
  result.checks.onChainIssuerMatchesCredential = Boolean(oc.issuer) && oc.issuer.toLowerCase() === issuerAddr;
  result.checks.onChainSubjectMatchesCredential = Boolean(oc.subject) && oc.subject.toLowerCase() === subjectAddr;
  if (oc.status === "Unknown") result.reasons.push("On-chain status is Unknown (credential was never issued on-chain)");
  if (oc.status === "Revoked") result.reasons.push("On-chain status is Revoked");
  if (!result.checks.onChainIssuerMatchesRecovered || !result.checks.onChainIssuerMatchesCredential) result.reasons.push("On-chain issuer does not match the signature/credential issuer");
  if (!result.checks.onChainSubjectMatchesCredential) result.reasons.push("On-chain subject does not match the credential subject");
  result.trusted = signatureValid && result.checks.onChainStatusActive && result.checks.onChainIssuerMatchesRecovered && result.checks.onChainIssuerMatchesCredential && result.checks.onChainSubjectMatchesCredential;
  if (result.trusted) result.reasons.push("Signature valid AND on-chain status Active with matching issuer and subject");
  return result;
}
