import { useState } from "react";
import { ethers } from "ethers";
import { hasContract, readContract, writeContract, STATUS } from "../lib/contract";
import { didForAddress } from "../lib/did";

export default function VerifierDashboard({ account, setMsg }) {
  const [target, setTarget] = useState(""); const [found, setFound] = useState(null);
  const [hist, setHist] = useState([]); const [note, setNote] = useState("KYC approved"); const [busy, setBusy] = useState("");
  const onChain = hasContract();

  async function lookup() {
    if (!onChain) return setMsg("Verifier actions are real blockchain transactions and need a deployed contract — set VITE_CONTRACT_ADDRESS first. There is no simulated verification in this dashboard.");
    if (!ethers.isAddress(target)) return setMsg("Enter a valid wallet address to look up.");
    setBusy("lookup");
    try {
      const c = await readContract(); const idn = await c.getIdentity(target);
      if (!idn.exists) { setFound(null); setHist([]); setMsg("No identity registered for that address."); }
      else { setFound({ status: STATUS[Number(idn.status)], ipfsCid: idn.ipfsCid, metadataHash: idn.metadataHash });
        const h = await c.getHistory(target); setHist([...h].reverse().map(r=>({status:STATUS[Number(r.status)], note:r.note, by:r.verifier, at:new Date(Number(r.timestamp)*1000).toISOString()})));
        const me = await c.verifiers(account).catch(()=>false); const owner = await c.owner();
        setMsg(`Found identity. You ${me || owner.toLowerCase()===account.toLowerCase() ? "ARE" : "are NOT"} an authorised verifier for it.`); }
    } catch (e) { setMsg("Error: " + (e.reason || e.message)); }
    setBusy("");
  }

  async function act(kind) {
    setBusy(kind);
    try { const c = await writeContract(); setMsg(`Confirm the ${kind} transaction in MetaMask…`);
      const tx = kind==="verify" ? await c.verifyIdentity(target, note) : await c.revokeIdentity(target, note); await tx.wait();
      setMsg(`Identity ${kind==="verify"?"verified":"revoked"} on-chain ✓`); await lookup();
    } catch (e) { setMsg("Error: " + (e.reason || e.shortMessage || e.message)); }
    setBusy("");
  }

  return (<>
    <section className="card"><h2>Verifier lookup</h2>
      <p>Look up any registered identity by wallet address. Verification and revocation here are <b>real on-chain transactions</b> and will fail unless your wallet is an authorised verifier (contract owner, or added with <code>addVerifier()</code>).</p>
      <div className="row"><input style={{flex:1}} placeholder="0x… wallet address" value={target} onChange={e=>setTarget(e.target.value)}/>
      <button onClick={lookup} disabled={busy==="lookup"}>Look up</button></div>
      {found && <><p>Status: <span className={"badge "+found.status.toLowerCase()}>{found.status}</span></p>
        <p className="mono">DID: {didForAddress(target)}</p><p className="mono">IPFS CID: {found.ipfsCid}</p>
        <input placeholder="Note / reason" value={note} onChange={e=>setNote(e.target.value)}/>
        <div className="row"><button onClick={()=>act("verify")} disabled={!!busy}>✓ Verify on-chain</button>
        <button className="danger" onClick={()=>act("revoke")} disabled={!!busy}>Revoke on-chain</button></div></>}
    </section>
    <section className="card"><h2>Subject's history</h2>
      {!hist.length ? <p>No history loaded.</p> : <ul className="timeline">{hist.map((h,i)=><li key={i}><b>{h.status}</b> — {h.note}<br/><small>{new Date(h.at).toLocaleString()} · by {String(h.by).slice(0,12)}…</small></li>)}</ul>}
    </section>
  </>);
}
