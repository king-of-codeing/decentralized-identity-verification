import { useState } from "react";
import { ethers } from "ethers";
import { hasContract, readContract, writeContract, browserProvider, STATUS } from "../lib/contract";
import { didForAddress } from "../lib/did";
import { createVerificationVC, signVC, vcHash, verifyVC } from "../lib/vc";

export default function VerifierDashboard({ account, chainId, setMsg }) {
  const [target, setTarget] = useState(""); const [found, setFound] = useState(null);
  const [hist, setHist] = useState([]); const [note, setNote] = useState("KYC approved"); const [busy, setBusy] = useState("");
  const [issuedVC, setIssuedVC] = useState(null);
  const PAGE = 5; const [histAsc, setHistAsc] = useState([]); const [histTotal, setHistTotal] = useState(0);
  const onChain = hasContract();

  async function lookup() {
    if (!onChain) return setMsg("Verifier actions are real blockchain transactions and need a deployed contract — set VITE_CONTRACT_ADDRESS first. There is no simulated verification in this dashboard.");
    if (!ethers.isAddress(target)) return setMsg("Enter a valid wallet address to look up.");
    setBusy("lookup");
    try { const c = await readContract(); const idn = await c.getIdentity(target);
      if (!idn.exists) { setFound(null); setHist([]); setMsg("No identity registered for that address."); }
      else { setFound({ status: STATUS[Number(idn.status)], ipfsCid: idn.ipfsCid, metadataHash: idn.metadataHash });
        await loadSubjectHistory(target, 0, true, c);
        const me = await c.verifiers(account).catch(()=>false); const owner = await c.owner();
        setMsg(`Found identity. You ${me || owner.toLowerCase()===account.toLowerCase() ? "ARE" : "are NOT"} an authorised verifier.`); }
    } catch (e) { setMsg("Error: " + (e.reason || e.message)); }
    setBusy("");
  }
  async function loadSubjectHistory(addr, offset, reset = false, existing = null) {
    const c = existing || await readContract();
    const [page, total] = await c.getHistoryPaginated(addr, offset, PAGE);
    const mapped = [...page].map(r=>({status:STATUS[Number(r.status)], note:r.note, by:r.verifier, at:new Date(Number(r.timestamp)*1000).toISOString()}));
    setHistTotal(Number(total));
    setHistAsc(prev => { const next = reset ? mapped : [...prev, ...mapped]; setHist([...next].reverse()); return next; });
  }
  async function act(kind) {
    setBusy(kind);
    try { const c = await writeContract(); setMsg(`Confirm the ${kind} transaction in MetaMask…`);
      const tx = kind==="verify" ? await c.verifyIdentity(target, note) : await c.revokeIdentity(target, note); await tx.wait();
      setMsg(`Identity ${kind==="verify"?"verified":"revoked"} on-chain ✓`); await lookup();
    } catch (e) { setMsg("Error: " + (e.reason || e.shortMessage || e.message)); }
    setBusy("");
  }
  // TRUSTED issuance: the VERIFIER signs, then the contract records it (onlyVerifier + subject must be Verified).
  async function issueVC() {
    if (!found || found.status !== "Verified") return setMsg("Subject must be Verified before a credential can be issued.");
    setBusy("vc");
    try {
      const provider = await browserProvider(); const signer = await provider.getSigner();
      const vc = createVerificationVC({ issuerDid: didForAddress(account, chainId||1), subjectDid: didForAddress(target, chainId||1), subjectName: "(name in subject's encrypted metadata)", ipfsCid: found.ipfsCid });
      const signed = await signVC(vc, signer); const h = vcHash(signed);
      const c = await writeContract(); setMsg("Confirm the credential-issuance transaction in MetaMask…");
      const tx = await c.issueCredential(target, h); await tx.wait();
      const check = verifyVC(signed);
      setIssuedVC({ vc: signed, hash: h });
      setMsg(`Credential issued ✓ Signed by you (verifier), recorded on-chain. Local signature check: ${check.valid ? "valid" : "INVALID"}. Download it and give it to the subject.`);
    } catch (e) { setMsg("Error: " + (e.reason || e.shortMessage || e.message)); }
    setBusy("");
  }
  async function revokeVC() {
    if (!issuedVC) return;
    setBusy("revokevc");
    try { const c = await writeContract(); const tx = await c.revokeCredential(issuedVC.hash); await tx.wait(); setMsg("Credential revoked on-chain ✓ Holders checking its status will now see Revoked."); }
    catch (e) { setMsg("Error: " + (e.reason || e.shortMessage || e.message)); }
    setBusy("");
  }
  function download(obj, name) { const a=document.createElement("a"); a.href=URL.createObjectURL(new Blob([JSON.stringify(obj,null,2)],{type:"application/json"})); a.download=name; a.click(); }

  return (<>
    <section className="card"><h2>Verifier lookup</h2>
      <p>Verification and revocation are <b>real on-chain transactions</b> enforcing the contract state machine (Pending → Verified → Revoked). They fail unless your wallet is an authorised verifier.</p>
      <div className="row"><input style={{flex:1}} placeholder="0x… wallet address" value={target} onChange={e=>setTarget(e.target.value)}/>
      <button onClick={lookup} disabled={busy==="lookup"}>Look up</button></div>
      {found && <><p>Status: <span className={"badge "+found.status.toLowerCase()}>{found.status}</span></p>
        <p className="mono">DID: {didForAddress(target, chainId||1)}</p><p className="mono">IPFS CID: {found.ipfsCid}</p>
        <input placeholder="Note / reason" value={note} onChange={e=>setNote(e.target.value)}/>
        <div className="row"><button onClick={()=>act("verify")} disabled={!!busy}>✓ Verify on-chain</button>
        <button className="danger" onClick={()=>act("revoke")} disabled={!!busy}>Revoke identity on-chain</button></div>
        <h3>Issue verification credential</h3>
        <p>Only available for a <b>Verified</b> subject. You (the verifier) sign it; the contract records issuance and revocation status. Users cannot issue trusted credentials to themselves.</p>
        <div className="row"><button onClick={issueVC} disabled={!!busy || found.status!=="Verified"}>Issue + sign credential</button>
        {issuedVC && <button onClick={()=>download(issuedVC.vc, "verifiable-credential.json")}>Download VC</button>}
        {issuedVC && <button className="danger" onClick={revokeVC} disabled={!!busy}>Revoke this credential</button>}</div>
        {issuedVC && <p className="mono">VC hash: {issuedVC.hash}</p>}
      </>}
    </section>
    <section className="card"><h2>Subject's history</h2>
      {!hist.length ? <p>No history loaded.</p> : <ul className="timeline">{hist.map((h,i)=><li key={i}><b>{h.status}</b> — {h.note}<br/><small>{new Date(h.at).toLocaleString()} · by {String(h.by).slice(0,12)}…</small></li>)}</ul>}
      {histAsc.length < histTotal && <div className="row"><button onClick={()=>loadSubjectHistory(target, histAsc.length)}>Load more history ({histAsc.length} of {histTotal})</button></div>}
    </section>
  </>);
}
