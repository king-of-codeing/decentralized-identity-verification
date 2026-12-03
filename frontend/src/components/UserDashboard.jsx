import { useState } from "react";
import { ethers } from "ethers";
import { uploadToIPFS, sha256Hex } from "../lib/ipfs";
import { hasContract, writeContract, readContract, STATUS } from "../lib/contract";
import { didForAddress, didDocument } from "../lib/did";
import { createVC, signVC, verifyVC, vcHash } from "../lib/vc";

export default function UserDashboard({ account, profile, setProfile, history, setHistory, setMsg }) {
  const [form, setForm] = useState({ fullName:"", email:"", country:"", docType:"Passport", docNumber:"" });
  const [busy, setBusy] = useState(""); const [vc, setVc] = useState(null); const [vcCheck, setVcCheck] = useState("");
  const onChain = hasContract();

  async function refreshFromChain(addr) {
    const c = await readContract();
    const idn = await c.getIdentity(addr);
    if (!idn.exists) return;
    const h = await c.getHistory(addr);
    setProfile({ fullName: profile?.fullName || "(on-chain profile — metadata on IPFS)", ipfsCid: idn.ipfsCid, metadataHash: idn.metadataHash, status: STATUS[Number(idn.status)], createdAt: new Date(Number(idn.createdAt)*1000).toISOString() });
    setHistory([...h].reverse().map(r => ({ status: STATUS[Number(r.status)], note: r.note, by: r.verifier, at: new Date(Number(r.timestamp)*1000).toISOString() })));
  }

  async function register(e) {
    e.preventDefault(); if (!account) return setMsg("Connect your wallet first.");
    setBusy("register"); setMsg("");
    try {
      const docHash = await sha256Hex(form.docNumber); // document number hashed locally, raw value never leaves the browser
      const payload = { name: form.fullName, email: form.email, country: form.country, docType: form.docType, docHash, wallet: account, createdAt: new Date().toISOString() };
      const ipfs = await uploadToIPFS(payload);
      const metadataHash = "0x" + (await sha256Hex(JSON.stringify(payload)));
      if (onChain) {
        const c = await writeContract();
        setMsg("Confirm the registration transaction in MetaMask…");
        const tx = await c.registerIdentity(ipfs.cid, metadataHash); await tx.wait();
        await refreshFromChain(account);
        setMsg(`Registered on-chain ✓ (IPFS: ${ipfs.mode}). Status: Pending — a verifier must approve it.`);
      } else {
        setProfile({ ...payload, ipfsCid: ipfs.cid, ipfsMode: ipfs.mode, metadataHash, status: "Pending" });
        setHistory(h => [{ status:"Pending", note:`Identity registered (demo, IPFS ${ipfs.mode})`, by: account, at: new Date().toISOString() }, ...h]);
        setMsg("Registered in DEMO mode — no contract address configured, so no blockchain transaction was sent.");
      }
    } catch (err) { setMsg("Error: " + (err.reason || err.shortMessage || err.message)); }
    setBusy("");
  }

  async function issueVC() {
    if (!profile) return;
    setBusy("vc");
    try {
      const base = createVC({ issuerDid: didForAddress(account), subjectDid: didForAddress(account), name: profile.fullName, status: profile.status, ipfsCid: profile.ipfsCid });
      let signed = base, note = "Unsigned (demo mode — connect MetaMask on-chain to sign).";
      if (window.ethereum) {
        const provider = new ethers.BrowserProvider(window.ethereum); const signer = await provider.getSigner();
        signed = await signVC(base, signer); note = "Signed with your wallet ✓";
        if (onChain) { const c = await writeContract(); const tx = await c.anchorCredential(vcHash(signed)); await tx.wait(); note += " — and its hash is anchored on-chain ✓"; }
      }
      setVc(signed); setMsg("Verifiable Credential issued. " + note);
    } catch (err) { setMsg("Error: " + (err.reason || err.message)); }
    setBusy("");
  }

  function checkVC() { if (!vc) return; const r = verifyVC(vc); setVcCheck(r.valid ? `✓ Valid — ${r.reason}. Recovered signer: ${r.recovered}` : `✗ Invalid — ${r.reason}`); }
  function download(obj, name) { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(obj,null,2)],{type:"application/json"})); a.download = name; a.click(); }

  return (<>
    <section className="card"><h2>Create your identity</h2>
      <form onSubmit={register}>
        <input required placeholder="Full name" value={form.fullName} onChange={e=>setForm({...form,fullName:e.target.value})}/>
        <input required type="email" placeholder="Email" value={form.email} onChange={e=>setForm({...form,email:e.target.value})}/>
        <input required placeholder="Country" value={form.country} onChange={e=>setForm({...form,country:e.target.value})}/>
        <select value={form.docType} onChange={e=>setForm({...form,docType:e.target.value})}><option>Passport</option><option>National ID</option><option>Driving Licence</option></select>
        <input required placeholder="Document number (hashed locally, never stored raw)" value={form.docNumber} onChange={e=>setForm({...form,docNumber:e.target.value})}/>
        <button disabled={busy==="register"}>{busy==="register" ? "Working…" : onChain ? "Register Identity (on-chain tx)" : "Register Identity (demo)"}</button>
      </form></section>

    <section className="card"><h2>Your profile & DID</h2>
      {!profile ? <p>No identity yet.</p> : <>
        <p><b>{profile.fullName}</b>{profile.email ? ` · ${profile.email}` : ""}</p>
        <p>Status: <span className={"badge "+(profile.status||"").toLowerCase()}>{profile.status}</span></p>
        <p className="mono">DID: {account ? didForAddress(account) : "—"}</p>
        <p className="mono">IPFS CID: {profile.ipfsCid} {profile.ipfsMode ? `(${profile.ipfsMode})` : ""}</p>
        <p className="mono">Metadata hash: {String(profile.metadataHash||"").slice(0,26)}…</p>
        <div className="row">
          <button onClick={()=>download(didDocument(account), "did-document.json")}>Download DID Document</button>
          <button onClick={issueVC} disabled={busy==="vc"}>{busy==="vc" ? "Signing…" : "Issue Signed VC"}</button>
          {vc && <button onClick={()=>download(vc, "verifiable-credential.json")}>Download VC</button>}
          {vc && <button onClick={checkVC}>Verify VC Signature</button>}
        </div>
        {vcCheck && <p>{vcCheck}</p>}
      </>}
    </section>

    <section className="card"><h2>Verification history</h2>
      {!history.length ? <p>No events yet.</p> : <ul className="timeline">{history.map((h,i)=><li key={i}><b>{h.status}</b> — {h.note}<br/><small>{new Date(h.at).toLocaleString()} · by {String(h.by).slice(0,12)}…</small></li>)}</ul>}
    </section>
  </>);
}
