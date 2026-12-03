import { useEffect, useState } from "react";
import { ethers } from "ethers";
import { hasContract, readContract, writeContract, browserProvider, STATUS } from "../lib/contract";
import { didForAddress } from "../lib/did";
import { createVerificationVC, signVC, vcHash, verifyVC, verifyCredentialTrust } from "../lib/vc";
import { Addr, StatusPill, Progress, humanErr, txUrl, Collapsible, shortMiddle } from "./ui.jsx";
import TrustVerdict from "./TrustVerdict.jsx";

const TX_STAGES = [
  { key: "confirm", label: "Confirm in wallet" },
  { key: "pending", label: "Pending on-chain" },
  { key: "confirmed", label: "Confirmed" },
];
const ISSUE_STAGES = [{ key: "signing", label: "Signing credential" }, ...TX_STAGES];

export default function VerifierDashboard({ account, chainId, setMsg }) {
  const [target, setTarget] = useState(""); const [found, setFound] = useState(null);
  const [hist, setHist] = useState([]); const [note, setNote] = useState("KYC approved"); const [busy, setBusy] = useState("");
  const [issuedVC, setIssuedVC] = useState(null); const [issuedTrust, setIssuedTrust] = useState(null);
  const [confirmRevoke, setConfirmRevoke] = useState(false); const [confirmRevokeVC, setConfirmRevokeVC] = useState(false);
  const [authState, setAuthState] = useState(null); // null = unknown, true/false = authorised verifier
  const [prog, setProg] = useState(null); const [result, setResult] = useState(null); // { title, hash, next }
  const PAGE = 5; const [histAsc, setHistAsc] = useState([]); const [histTotal, setHistTotal] = useState(0);
  const onChain = hasContract();
  const validAddr = target === "" ? null : ethers.isAddress(target);

  // Authorisation indicator: the same two reads the lookup has always performed
  // (verifiers(account) and owner()), surfaced as state instead of a sentence.
  useEffect(() => {
    let live = true;
    (async () => {
      if (!account || !onChain) { setAuthState(null); return; }
      try { const c = await readContract(); const me = await c.verifiers(account).catch(() => false); const owner = await c.owner();
        if (live) setAuthState(Boolean(me) || owner.toLowerCase() === account.toLowerCase());
      } catch { if (live) setAuthState(null); }
    })();
    return () => { live = false; };
  }, [account, onChain]);

  async function lookup() {
    if (!onChain) return setMsg("Verifier actions are real blockchain transactions and need a deployed contract — set VITE_CONTRACT_ADDRESS first. There is no simulated verification in this dashboard.");
    if (!ethers.isAddress(target)) return setMsg("Enter a valid wallet address to look up.");
    setBusy("lookup"); setConfirmRevoke(false); setConfirmRevokeVC(false); setResult(null);
    try { const c = await readContract(); const idn = await c.getIdentity(target);
      if (!idn.exists) { setFound(null); setHist([]); setMsg("No identity registered for that address."); }
      else { setFound({ status: STATUS[Number(idn.status)], ipfsCid: idn.ipfsCid, metadataHash: idn.metadataHash });
        await loadSubjectHistory(target, 0, true, c);
        const me = await c.verifiers(account).catch(()=>false); const owner = await c.owner();
        setAuthState(Boolean(me) || owner.toLowerCase()===account.toLowerCase());
        setMsg(""); }
    } catch (e) { setMsg("Error: " + (e.reason || e.message)); }
    setBusy("");
  }
  function lookUpAnother() { setFound(null); setHist([]); setHistAsc([]); setHistTotal(0); setTarget(""); setResult(null); setProg(null); setIssuedVC(null); setIssuedTrust(null); setConfirmRevoke(false); setConfirmRevokeVC(false); }
  async function loadSubjectHistory(addr, offset, reset = false, existing = null) {
    const c = existing || await readContract();
    const [page, total] = await c.getHistoryPaginated(addr, offset, PAGE);
    const mapped = [...page].map(r=>({status:STATUS[Number(r.status)], note:r.note, by:r.verifier, at:new Date(Number(r.timestamp)*1000).toISOString()}));
    setHistTotal(Number(total));
    setHistAsc(prev => { const next = reset ? mapped : [...prev, ...mapped]; setHist([...next].reverse()); return next; });
  }
  async function act(kind) {
    setBusy(kind); setConfirmRevoke(false); setResult(null);
    const done = []; let txHash = null;
    setProg({ stages: TX_STAGES, active: "confirm", done: [], failed: null, txHash: null, detail: "" });
    try { const c = await writeContract();
      const tx = kind==="verify" ? await c.verifyIdentity(target, note) : await c.revokeIdentity(target, note);
      txHash = tx.hash; done.push("confirm"); setProg({ stages: TX_STAGES, active: "pending", done: [...done], failed: null, txHash, detail: "" });
      await tx.wait();
      done.push("pending"); setProg({ stages: TX_STAGES, active: null, done: [...done, "confirmed"], failed: null, txHash, detail: "" });
      const res = { title: kind === "verify" ? "Identity verified on-chain" : "Identity revoked on-chain", hash: txHash, tone: kind === "revoke" ? "danger" : undefined,
        next: kind === "verify" ? "You can now issue a credential to this subject." : "The subject's profile and history now show Revoked. This cannot be undone." };
      await lookup(); setResult(res); setMsg("");
    } catch (e) { const h = humanErr(e); setProg({ stages: TX_STAGES, active: null, done: [...done], failed: done.includes("confirm") ? "pending" : "confirm", txHash, detail: h.detail }); setMsg(h.plain); }
    setBusy("");
  }
  // TRUSTED issuance: the VERIFIER signs, then the contract records it (onlyVerifier + subject must be Verified).
  async function issueVC() {
    if (!found || found.status !== "Verified") return setMsg("Subject must be Verified before a credential can be issued.");
    setBusy("vc"); setResult(null);
    const done = []; let txHash = null; let stage = "signing";
    setProg({ stages: ISSUE_STAGES, active: stage, done: [], failed: null, txHash: null, detail: "" });
    const advance = (n) => { done.push(stage); stage = n; setProg({ stages: ISSUE_STAGES, active: stage, done: [...done], failed: null, txHash, detail: "" }); };
    try {
      const provider = await browserProvider(); const signer = await provider.getSigner();
      const vc = createVerificationVC({ issuerDid: didForAddress(account, chainId||1), subjectDid: didForAddress(target, chainId||1), subjectName: "(name in subject's encrypted metadata)", ipfsCid: found.ipfsCid });
      const signed = await signVC(vc, signer); const h = vcHash(signed);
      advance("confirm");
      const c = await writeContract(); setMsg("Confirm the credential-issuance transaction in MetaMask…");
      const tx = await c.issueCredential(target, h); txHash = tx.hash;
      advance("pending");
      await tx.wait();
      done.push("pending"); setProg({ stages: ISSUE_STAGES, active: null, done: [...done, "confirmed"], failed: null, txHash, detail: "" });
      const check = verifyVC(signed);
      setIssuedVC({ vc: signed, hash: h }); setConfirmRevokeVC(false);
      try { setIssuedTrust(await verifyCredentialTrust(signed, await readContract())); } catch { setIssuedTrust(null); }
      setResult({ title: "Credential issued and recorded on-chain", hash: txHash,
        next: `Download the credential and give it to the subject. Local signature check: ${check.valid ? "valid" : "INVALID"}.` });
      setMsg("");
    } catch (e) { const he = humanErr(e); setProg({ stages: ISSUE_STAGES, active: null, done: [...done], failed: stage, txHash, detail: he.detail }); setMsg(he.plain); }
    setBusy("");
  }
  async function revokeVC() {
    if (!issuedVC) return;
    setBusy("revokevc"); setConfirmRevokeVC(false); setResult(null);
    const done = []; let txHash = null;
    setProg({ stages: TX_STAGES, active: "confirm", done: [], failed: null, txHash: null, detail: "" });
    try { const c = await writeContract(); const tx = await c.revokeCredential(issuedVC.hash); txHash = tx.hash;
      done.push("confirm"); setProg({ stages: TX_STAGES, active: "pending", done: [...done], failed: null, txHash, detail: "" });
      await tx.wait();
      done.push("pending"); setProg({ stages: TX_STAGES, active: null, done: [...done, "confirmed"], failed: null, txHash, detail: "" });
      try { setIssuedTrust(await verifyCredentialTrust(issuedVC.vc, await readContract())); } catch { /* keep previous */ }
      setResult({ title: "Credential revoked on-chain", hash: txHash, tone: "danger", next: "Anyone checking this credential now sees Revoked, and the trust check fails." });
      setMsg("");
    }
    catch (e) { const h = humanErr(e); setProg({ stages: TX_STAGES, active: null, done: [...done], failed: done.includes("confirm") ? "pending" : "confirm", txHash, detail: h.detail }); setMsg(h.plain); }
    setBusy("");
  }
  function download(obj, name) { const a=document.createElement("a"); a.href=URL.createObjectURL(new Blob([JSON.stringify(obj,null,2)],{type:"application/json"})); a.download=name; a.click(); }

  const verifyDisabledReason = !found ? "" : found.status === "Verified" ? "Already verified" : found.status === "Revoked" ? "Identity revoked — cannot verify" : "";
  const revokeDisabledReason = !found ? "" : found.status === "Pending" ? "Only a verified identity can be revoked" : found.status === "Revoked" ? "Already revoked" : "";

  return (<>
    <div className="acting-as" aria-label="Acting as verifier">
      <span><b>Acting as verifier</b></span>
      {account ? <span className="who">{account.slice(0,6)}…{account.slice(-4)}</span> : <span>no wallet connected</span>}
      <span className="key-state"><span className={"dot " + (!onChain || !account ? "off" : authState === null ? "warn" : authState ? "on" : "warn")}></span>
      {!onChain ? "No contract configured" : !account ? "Connect a wallet" : authState === null ? "Checking authorisation…" : authState ? "Authorised verifier" : "Not an authorised verifier"}</span>
    </div>

    <section className="section">
      <h2>Look up a subject</h2>
      <p className="lede">Look up a subject by wallet address to see their on-chain identity status.</p>
      <Collapsible small title="How this works">
        <p>Verification and revocation are <b>real on-chain transactions</b> enforcing the contract state machine (Pending → Verified → Revoked). They fail unless your wallet is an authorised verifier.</p>
        <p>Subjects cannot issue trusted credentials to themselves — a self-signed credential fails the trust check, because the contract records who issued each credential and the checker compares it with the credential's issuer.</p>
      </Collapsible>
      <div className="row" style={{marginTop:0}}>
        <div className="field" style={{flex:1, minWidth:240}}><input className="mono" placeholder="0x… subject wallet address" value={target} onChange={e=>setTarget(e.target.value)} aria-label="Subject wallet address" aria-invalid={validAddr === false}/>
        {validAddr === false && <div className="hint" style={{color:"var(--danger)"}}>That doesn't look like a valid Ethereum address yet.</div>}</div>
        {found
          ? <button className="btn-block" onClick={lookUpAnother}>Look up another</button>
          : <button className="btn-block primary" onClick={lookup} disabled={busy==="lookup" || validAddr !== true}>{busy==="lookup" ? "Looking up…" : "Look up identity"}</button>}
      </div>
      {found && <>
        <dl className="kv" style={{marginTop:20}}>
          <dt>Status</dt><dd><StatusPill status={found.status} /></dd>
          <dt>Subject DID</dt><dd><Addr value={didForAddress(target, chainId||1)} head={18} tail={10} /></dd>
          <dt>IPFS CID</dt><dd><Addr value={found.ipfsCid} head={14} tail={10} /></dd>
          <dt>Ciphertext hash</dt><dd><Addr value={found.metadataHash} head={14} tail={10} /></dd>
        </dl>
        <div className="field" style={{marginTop:16}}><label htmlFor="v-note">Note / reason (recorded on-chain)</label><input id="v-note" placeholder="Note / reason" value={note} onChange={e=>setNote(e.target.value)}/></div>
        {prog?.active ? <Progress stages={prog.stages} active={prog.active} done={prog.done} failed={prog.failed} txHash={prog.txHash} title="Transaction progress" /> : <>
        <div className="row stack-mobile">
          <div className="btn-col"><button className={found.status === "Pending" ? "primary" : ""} onClick={()=>act("verify")} disabled={!!busy || found.status !== "Pending"}>Verify identity on-chain</button>
          {verifyDisabledReason && <span className="hint">{verifyDisabledReason}</span>}</div>
        </div>

        <div className="danger-zone" style={{marginTop:16}}>
          {!confirmRevoke
            ? <div className="row stack-mobile" style={{marginTop:0}}><div className="btn-col"><button className="danger" onClick={()=>setConfirmRevoke(true)} disabled={!!busy || found.status !== "Verified"}>Revoke identity…</button>
              {revokeDisabledReason && <span className="hint">{revokeDisabledReason}</span>}</div></div>
            : <><p className="revoke-q">Revoke {shortMiddle(target, 6, 4)}?</p>
              <div className="row stack-mobile" style={{marginTop:0}}><button className="danger confirm" onClick={()=>act("revoke")} disabled={!!busy}>Confirm revocation</button>
              <button className="ghost" onClick={()=>setConfirmRevoke(false)}>Cancel</button></div>
              <p className="confirm-note">This is recorded on-chain and cannot be undone. The subject's status becomes Revoked and verifiers will see the reason you entered above.</p></>}
        </div>

        <h3>Issue a verification credential</h3>
        <p className="lede">Sign a verification credential for this subject; the contract records its issuance and revocation status.</p>
        <dl className="kv">
          <dt>Subject</dt><dd><Addr value={target} head={10} tail={8} /></dd>
          <dt>Credential type</dt><dd>IdentityVerificationCredential</dd>
          <dt>Issuer</dt><dd>You — the connected verifier wallet</dd>
          <dt>Expires</dt><dd>1 year from issuance (set by the credential format)</dd>
        </dl>
        <div className="row stack-mobile">
          <div className="btn-col"><button className={found.status === "Verified" ? "primary" : ""} onClick={issueVC} disabled={!!busy || found.status!=="Verified"}>Issue credential</button>
          {found.status !== "Verified" && <span className="hint">Subject must be Verified before a credential can be issued.</span>}</div>
          {issuedVC && <button onClick={()=>download(issuedVC.vc, "verifiable-credential.json")}>Download credential</button>}
        </div>
        {issuedVC && <dl className="kv" style={{marginTop:12}}><dt>Credential hash</dt><dd><Addr value={issuedVC.hash} head={14} tail={10} /></dd></dl>}
        {issuedVC && issuedTrust && <TrustVerdict vc={issuedVC.vc} result={issuedTrust} />}

        {issuedVC && <div className="danger-zone">
          <div className="row stack-mobile" style={{marginTop:0}}>
            {!confirmRevokeVC
              ? <button className="danger" onClick={()=>setConfirmRevokeVC(true)} disabled={!!busy}>Revoke this credential…</button>
              : <><button className="danger confirm" onClick={revokeVC} disabled={!!busy}>Confirm credential revocation</button>
                <button className="ghost" onClick={()=>setConfirmRevokeVC(false)}>Cancel</button></>}
          </div>
          {confirmRevokeVC && <p className="confirm-note">This is recorded on-chain and cannot be undone. Every future trust check on this credential will fail.</p>}
        </div>}
        </>}
      </>}
      {prog && !prog.active && !result && <Progress stages={prog.stages} active={prog.active} done={prog.done} failed={prog.failed} txHash={prog.txHash} title="Transaction progress" />}
      {prog?.failed && prog.detail && <details className="disclosure" style={{marginTop:12}}><summary style={{fontSize:14, padding:"10px 16px"}}>Show details <span className="chev">›</span></summary><div className="body"><p style={{fontFamily:"IBM Plex Mono, monospace", fontSize:12}}>{prog.detail}</p></div></details>}
      {result && <div className={"result-card" + (result.tone === "danger" ? " danger" : "")}>
        <div className="rc-title">{result.title} ✓</div>
        <p>Transaction <Addr value={result.hash} head={10} tail={8} /> · <a href={txUrl(result.hash)} target="_blank" rel="noreferrer">View on Etherscan</a></p>
        <p>{result.next}</p>
      </div>}
    </section>

    <Collapsible title="Subject's history" defaultOpen={typeof window !== "undefined" && window.innerWidth > 640}>
      {!hist.length ? <p className="empty-line">No activity yet.</p> : <ul className="history">{hist.map((h,i)=><li key={i}><span className="h-status"><StatusPill status={h.status} /></span><span className="h-note">{h.note}</span><span className="h-meta">{new Date(h.at).toLocaleString()} · by {String(h.by).slice(0,12)}…</span></li>)}</ul>}
      {histAsc.length < histTotal && <div className="row"><button onClick={()=>loadSubjectHistory(target, histAsc.length)}>Load more history ({histAsc.length} of {histTotal})</button></div>}
    </Collapsible>
  </>);
}
