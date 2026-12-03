import { Addr, shortMiddle } from "./ui.jsx";

// The credential verdict card, shared by the user and verifier views.
// Presentation only: every value comes from the existing verifyCredentialTrust /
// verifyVC results — the trust logic itself is unchanged and lives in lib/vc.js.
function Row({ label, value, state }) {
  const glyph = state === "good" ? "✓" : state === "bad" ? "✕" : "–";
  const sr = state === "good" ? "passed" : state === "bad" ? "failed" : "not checked";
  return (<div className="check">
    <span className="k"><span className={"glyph " + state} aria-hidden="true">{glyph}</span>{label}<span className="sr-only">({sr})</span></span>
    <span className={"v " + state}>{value}</span>
  </div>);
}
const fmtDate = (d) => { try { return new Date(d).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }); } catch { return "—"; } };
const addrOf = (did) => { const m = String(did || "").match(/(0x[0-9a-fA-F]{40})\s*$/); return m ? m[1] : String(did || ""); };

export default function TrustVerdict({ vc, result }) {
  if (!result) return null;
  if (result.error) {
    return (<div className="trust unknown">
      <div className="verdict">Could not check this credential</div>
      <ul className="reasons"><li>{result.error}</li></ul>
    </div>);
  }
  const status = result.onChain?.status || null;
  let tone, headline, sub = "";
  if (result.trusted) {
    tone = "trusted";
    headline = "Trusted: signature valid and active on-chain";
  } else if (!result.signatureValid) {
    tone = "revoked";
    headline = "Not trusted: signature is invalid";
    sub = "The signature does not match the issuer named in this credential.";
  } else if (status === "Revoked") {
    tone = "revoked";
    headline = "Not trusted: credential was revoked";
    sub = "The issuer withdrew trust in this credential.";
  } else if (status === "Unknown") {
    tone = "unknown";
    headline = "Not trusted: no on-chain record of this credential";
    sub = "No on-chain record exists for this credential, so there is nothing to trust.";
  } else if (!status) {
    tone = "unknown";
    headline = "Not trusted: on-chain status was not checked";
    sub = "Without a contract connection, only the signature can be checked — and a valid signature alone is not trust.";
  } else {
    tone = "unknown";
    headline = "Not trusted";
  }
  const c = result.checks || {};
  // Omit the reasons list when it only repeats what the headline already says:
  // a single reason on a Trusted / Revoked / Unknown verdict adds nothing.
  const reasons = result.reasons || [];
  const showReasons = reasons.length > 1 || (reasons.length === 1 && !result.trusted && status !== "Revoked" && status !== "Unknown");
  return (<div className={"trust " + tone}>
    <div className="verdict">{headline}</div>
    {sub && <p className="verdict-sub">{sub}</p>}
    {vc && <dl className="kv verdict-meta">
      <dt>Issuer</dt><dd><Addr value={addrOf(vc.issuer)} head={10} tail={8} /><span className="did-line">DID <Addr value={vc.issuer} head={16} tail={8} /></span></dd>
      <dt>Subject</dt><dd><Addr value={addrOf(vc.credentialSubject?.id)} head={10} tail={8} /><span className="did-line">DID <Addr value={vc.credentialSubject?.id} head={16} tail={8} /></span></dd>
      <dt>Issued</dt><dd>{fmtDate(vc.issuanceDate)}</dd>
      <dt>Expires</dt><dd>{vc.expirationDate ? fmtDate(vc.expirationDate) : "No expiry in credential"}</dd>
    </dl>}
    <div className="checks">
      <Row label="Signature" value={result.signatureValid ? "Valid" : "Invalid"} state={result.signatureValid ? "good" : "bad"} />
      <Row label="On-chain status" value={status || "Not checked"} state={status === "Active" ? "good" : status ? "bad" : "neutral"} />
      <Row label="Issuer match" value={c.onChainIssuerMatchesRecovered && c.onChainIssuerMatchesCredential ? "Match" : "Mismatch / unverifiable"} state={c.onChainIssuerMatchesRecovered && c.onChainIssuerMatchesCredential ? "good" : "bad"} />
      <Row label="Subject match" value={c.onChainSubjectMatchesCredential ? "Match" : "Mismatch / unverifiable"} state={c.onChainSubjectMatchesCredential ? "good" : "bad"} />
      <Row label="Expiry" value={c.notExpired ? "Within validity" : "Expired or no expiry set"} state={c.notExpired ? "good" : "bad"} />
    </div>
    {showReasons && <ul className="reasons">{reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>}
  </div>);
}
