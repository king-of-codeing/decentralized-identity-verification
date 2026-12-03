import { useState } from "react";
import { ethers } from "ethers";
import { hasContract, readContract, writeContract, browserProvider, STATUS } from "../lib/contract";
import { didForAddress } from "../lib/did";
import { createVerificationVC, signVC, vcHash, verifyVC } from "../lib/vc";

export default function VerifierDashboard({ account, chainId, setMsg }) {
  const [target, setTarget] = useState(""); const [found, setFound] = useState(null);
  const [hist, setHist] = useState([]); const [note, setNote] = useState("KYC approved"); const [busy, setBusy] = useState("");
  const [issuedVC, setIssuedVC] = useState(null);
  const [confirmRevoke, setConfirmRevoke] = useState(false); const [confirmRevokeVC, setConfirmRevokeVC] = useState(false);
  const PAGE = 5; const [histAsc, setHistAsc] = useState([]); const [histTotal, setHistTotal] = useState(0);
  const onChain = hasContract();

  async function lookup() {
    if (!onChain) return setMsg("Verifier actions are real blockchain transactions and need a deployed contract — set VITE_CONTRACT_ADDRESS first. There is no simulated verification in this dashboard.");
    if (!ethers.isAddress(target)) return setMsg("Enter a valid wallet address to look up.");
    setBusy("lookup"); setConfirmRevoke(false); setConfirmRevokeVC(false);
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
    setBusy(kind); setConfirmRevoke(false);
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
      setIssuedVC({ vc: signed, hash: h }); setConfirmRevokeVC(false);
      setMsg(`Credential issued ✓ Signed by you (verifier), recorded on-chain. Local signature check: ${check.valid ? "valid" : "INVALID"}. Download it and give it to the subject.`);
    } catch (e) { setMsg("Error: " + (e.reason || e.shortMessage || e.message)); }
    setBusy("");
  }
  async function revokeVC() {
    if (!issuedVC) return;
    setBusy("revokevc"); setConfirmRevokeVC(false);
    try { const c = await writeContract(); const tx = await c.revokeCredential(issuedVC.hash); await tx.wait(); setMsg("Credential revoked on-chain ✓ Holders checking its status will now see Revoked."); }
    catch (e) { setMsg("Error: " + (e.reason || e.shortMessage || e.message)); }
    setBusy("");
  }
  function download(obj, name) { const a=document.createElement("a"); a.href=URL.createObjectURL(new Blob([JSON.stringify(obj,null,2)],{type:"application/json"})); a.download=name; a.click(); }

  return (<>
    <section className="section">
      <h2>Look up a subject</h2>
      <p className="lede">Verification and revocation are <b>real on-chain transactions</b> enforcing the contract state machine (Pending → Verified → Revoked). They fail unless your wallet is an authorised verifier.</p>
      <div className="row" style={{marginTop:0}}>
        <div className="field" style={{flex:1, minWidth:240}}><input className="mono" placeholder="0x… wallet address" value={target} onChange={e=>setTarget(e.target.value)} aria-label="Subject wallet address"/></div>
        <button className="primary" onClick={lookup} disabled={busy==="lookup"}>{busy==="lookup" ? "Looking up…" : "Look up identity"}</button>
      </div>
      {found && <>
        <dl className="kv" style={{marginTop:20}}>
          <dt>Status</dt><dd><span className={"badge "+found.status.toLowerCase()}>{found.status}</span></dd>
          <dt>Subject DID</dt><dd className="mono">{didForAddress(target, chainId||1)}</dd>
          <dt>IPFS CID</dt><dd className="mono">{found.ipfsCid}</dd>
          <dt>Ciphertext hash</dt><dd className="mono">{String(found.metadataHash||"").slice(0,26)}…</dd>
        </dl>
        <div className="field" style={{marginTop:16}}><label htmlFor="v-note">Note / reason (recorded on-chain)</label><input id="v-note" placeholder="Note / reason" value={note} onChange={e=>setNote(e.target.value)}/></div>
        <div className="row">
          <button className="primary" onClick={()=>act("verify")} disabled={!!busy}>Verify identity on-chain</button>
          {!confirmRevoke
            ? <button className="danger" onClick={()=>setConfirmRevoke(true)} disabled={!!busy}>Revoke identity…</button>
            : <><button className="danger confirm" onClick={()=>act("revoke")} disabled={!!busy}>Confirm revocation — this is recorded on-chain</button>
              <button className="ghost" onClick={()=>setConfirmRevoke(false)}>Cancel</button></>}
        </div>

        <h3>Issue a verification credential</h3>
        <p className="lede">Available only for a <b>Verified</b> subject. You sign the credential with your verifier wallet; the contract records its issuance and revocation status. Subjects cannot issue trusted credentials to themselves — a self-signed credential fails the trust check.</p>
        <div className="row">
          <button className="primary" onClick={issueVC} disabled={!!busy || found.status!=="Verified"}>Issue credential</button>
          {issuedVC && <button onClick={()=>download(issuedVC.vc, "verifiable-credential.json")}>Download credential</button>}
          {issuedVC && !confirmRevokeVC && <button className="danger" onClick={()=>setConfirmRevokeVC(true)} disabled={!!busy}>Revoke this credential…</button>}
          {issuedVC && confirmRevokeVC && <><button className="danger confirm" onClick={revokeVC} disabled={!!busy}>Confirm credential revocation</button><button className="ghost" onClick={()=>setConfirmRevokeVC(false)}>Cancel</button></>}
        </div>
        {issuedVC && <dl className="kv" style={{marginTop:12}}><dt>Credential hash</dt><dd className="mono">{issuedVC.hash}</dd><dt>Status</dt><dd>Recorded on-chain. Anyone checking this credential sees its current status — revoking here makes every future trust check fail.</dd></dl>}
      </>}
    </section>

    <section className="section">
      <h2>Subject's history</h2>
      {!hist.length ? <div className="empty">No history loaded. Look up a subject to see their on-chain verification history.</div> : <ul className="history">{hist.map((h,i)=><li key={i}><span className="h-status">{h.status}</span><span className="h-note">{h.note}</span><span className="h-meta">{new Date(h.at).toLocaleString()} · by {String(h.by).slice(0,12)}…</span></li>)}</ul>}
      {histAsc.length < histTotal && <div className="row"><button onClick={()=>loadSubjectHistory(target, histAsc.length)}>Load more history ({histAsc.length} of {histTotal})</button></div>}
    </section>
  </>);
}
