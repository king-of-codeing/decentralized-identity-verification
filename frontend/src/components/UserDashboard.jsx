import { useEffect, useRef, useState } from "react";
import { uploadEncryptedEnvelope, fetchFromIPFS, proxyConfigured } from "../lib/ipfs";
import { generateKey, importKey, hasKey, forgetKey, encryptPayload, decryptPayload, sha256Hex, exportKeyWithPassword, importKeyWithPassword } from "../lib/crypto";
import { hasContract, writeContract, readContract, browserProvider, walletSigner, STATUS } from "../lib/contract";
import { didForAddress, didDocument, resolveDID } from "../lib/did";
import { verifyCredentialTrust } from "../lib/vc";

const demoKey = (acct) => "did-demo-envelope-" + (acct || "").toLowerCase();
function download(obj, name, type = "application/json") { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([typeof obj === "string" ? obj : JSON.stringify(obj, null, 2)], { type })); a.download = name; a.click(); }

export default function UserDashboard({ account, chainId, profile, setProfile, history, setHistory, setMsg }) {
  const [form, setForm] = useState({ fullName:"", email:"", country:"", docType:"Passport", docNumber:"" });
  const [busy, setBusy] = useState(""); const [keyReady, setKeyReady] = useState(hasKey());
  const [envelope, setEnvelope] = useState(null); const [locked, setLocked] = useState(null); // {cid,status} when metadata can't be decrypted yet
  const [vcText, setVcText] = useState(""); const [vcResult, setVcResult] = useState("");
  const [backupPw, setBackupPw] = useState("");
  const PAGE = 5; const [chainHist, setChainHist] = useState([]); const [histTotal, setHistTotal] = useState(0); const [demoVisible, setDemoVisible] = useState(PAGE);
  const prevAccount = useRef("");
  const onChain = hasContract();
  const did = account ? didForAddress(account, chainId || 1) : "";

  // Wallet change: drop the previous wallet's key + personal data from memory.
  useEffect(() => {
    if (prevAccount.current && account && prevAccount.current !== account) { forgetKey(); setKeyReady(false); setProfile(null); setHistory([]); setEnvelope(null); setLocked(null); setMsg("Wallet changed — previous profile and encryption key cleared from memory."); }
    prevAccount.current = account || prevAccount.current;
  }, [account]);

  // PROFILE PERSISTENCE: on connect, restore from chain -> IPFS -> decrypt.
  useEffect(() => { if (account && onChain) restoreFromChain(); }, [account, onChain]);

  async function restoreFromChain() {
    try {
      const c = await readContract(); const idn = await c.getIdentity(account);
      if (!idn.exists) { setMsg("Connected. No on-chain identity found for this wallet yet — register below."); return; }
      await loadHistoryPage(account, 0, true);
      const pub = { ipfsCid: idn.ipfsCid, metadataHash: idn.metadataHash, status: STATUS[Number(idn.status)] };
      let env = null;
      try { env = await fetchFromIPFS(idn.ipfsCid); } catch (e) { setLocked(pub); setMsg("Identity found on-chain, but IPFS retrieval failed: " + e.message + " You can retry or re-register."); return; }
      setEnvelope(env);
      if (hasKey()) { try { const data = await decryptPayload(env); setProfile({ ...pub, fullName: data.name, email: data.email, country: data.country }); setLocked(null); setMsg("Profile restored from chain + IPFS and decrypted ✓"); return; } catch { /* fall through to locked */ } }
      setLocked(pub); setProfile(null); setMsg("Identity restored from chain. Import your encryption-key backup to decrypt your profile metadata.");
    } catch (e) { setMsg("Restore failed: " + (e.reason || e.message)); }
  }

  async function loadHistoryPage(acct, offset, reset = false) {
    const c = await readContract();
    const [page, total] = await c.getHistoryPaginated(acct, offset, PAGE);
    const mapped = [...page].map(r => ({ status: STATUS[Number(r.status)], note: r.note, by: r.verifier, at: new Date(Number(r.timestamp) * 1000).toISOString() }));
    setHistTotal(Number(total));
    setChainHist(prev => { const next = reset ? mapped : [...prev, ...mapped]; setHistory([...next].reverse()); return next; });
  }

  async function makeKey() { const raw = await generateKey(); setKeyReady(true); download(raw, "identity-encryption-key-BACKUP.txt", "text/plain"); setMsg("Encryption key generated and downloaded as a backup file. KEEP IT SAFE: if you lose it, your encrypted IPFS metadata can never be decrypted. The key lives only in this page's memory — it is not stored anywhere."); }
  async function downloadProtectedBackup() {
    try { const backup = await exportKeyWithPassword(backupPw); download(backup, "identity-key-PASSWORD-PROTECTED-backup.json"); setMsg("Password-protected key backup downloaded (PBKDF2-HMAC-SHA256, 250k iterations + AES-256-GCM). Neither the key nor your password was stored anywhere."); }
    catch (err) { setMsg("Protected backup failed: " + err.message); }
  }
  async function loadKeyFile(e) {
    const f = e.target.files?.[0]; if (!f) return;
    try {
      const text = await f.text();
      let parsed = null; try { parsed = JSON.parse(text); } catch {}
      if (parsed?.type === "password-protected-key-backup") {
        if (!backupPw) return setMsg("Enter your backup password first, then choose the protected backup file again.");
        await importKeyWithPassword(parsed, backupPw);
      } else await importKey(text);
      setKeyReady(true);
      if (envelope) { const data = await decryptPayload(envelope); setProfile(p => ({ ...(locked || p || {}), fullName: data.name, email: data.email, country: data.country })); setLocked(null); setMsg("Key imported — profile decrypted ✓"); }
      else if (!onChain) { const raw = localStorage.getItem(demoKey(account)); if (raw) { const env = JSON.parse(raw); const data = await decryptPayload(env); setProfile({ fullName: data.name, email: data.email, country: data.country, ipfsCid: "demo-local", status: "Pending" }); setMsg("Demo profile decrypted from local ciphertext ✓"); } }
      else setMsg("Key imported. Restoring…"), restoreFromChain();
    } catch (err) { setMsg("Key/decryption failed: " + err.message + " (wrong key files fail on purpose — AES-GCM authentication)"); }
  }

  async function register(e) {
    e.preventDefault(); if (!account) return setMsg("Connect your wallet first.");
    if (!hasKey()) return setMsg("Generate (or import) your encryption key first — your identity is encrypted before anything is uploaded.");
    setBusy("register"); setMsg("");
    try {
      const docHash = await sha256Hex(form.docNumber);
      const payload = { name: form.fullName, email: form.email, country: form.country, docType: form.docType, docHash, wallet: account, createdAt: new Date().toISOString() };
      const env = await encryptPayload(payload, did); setEnvelope(env);
      const metadataHash = "0x" + await sha256Hex(env.ciphertext);
      if (onChain) {
        const up = await uploadEncryptedEnvelope(env, await walletSigner());
        if (!up.cid) throw new Error(up.note || "IPFS upload unavailable in on-chain mode without a proxy.");
        const c = await writeContract(); setMsg("Confirm the registration transaction in MetaMask…");
        const tx = await c.registerIdentity(up.cid, metadataHash); await tx.wait();
        setMsg(`Registered on-chain ✓ Encrypted metadata on IPFS (${up.mode}): ${up.cid}`); await restoreFromChain();
      } else {
        localStorage.setItem(demoKey(account), JSON.stringify(env)); // ciphertext ONLY - keys are never persisted
        setProfile({ fullName: form.fullName, email: form.email, country: form.country, ipfsCid: "demo-local (ciphertext in local storage)", metadataHash, status: "Pending" });
        setHistory(h => [{ status: "Pending", note: "Identity registered (demo, encrypted)", by: account, at: new Date().toISOString() }, ...h]);
        setMsg("Registered in DEMO mode — payload was encrypted, but no IPFS upload or blockchain transaction happened (no proxy/contract configured).");
      }
    } catch (err) { setMsg("Error: " + (err.reason || err.shortMessage || err.message)); }
    setBusy("");
  }

  async function checkVC() {
    try { const vc = JSON.parse(vcText);
      const r = await verifyCredentialTrust(vc, onChain ? await readContract() : null);
      setVcResult(`Signature: ${r.signatureValid ? "VALID ✓" : "INVALID ✗"}  ·  Complete trust: ${r.trusted ? "TRUSTED ✓" : "NOT TRUSTED ✗"} — ${r.reasons.join("; ")}${r.onChain ? ` (on-chain status: ${r.onChain.status})` : ""}`);
    } catch (e) { setVcResult("✗ " + e.message); }
  }

  const shown = profile || (locked ? { fullName: "(encrypted — import key to view)", ipfsCid: locked.ipfsCid, metadataHash: locked.metadataHash, status: locked.status } : null);
  return (<>
    <section className="card"><h2>1. Encryption key</h2>
      <p>Your identity metadata is encrypted with <b>AES-256-GCM</b> in your browser before upload. The key is held <b>only in memory</b>, never in local/session storage.</p>
      <div className="row"><button onClick={makeKey}>Generate key + download backup</button>
      <label className="filebtn">Import key backup<input type="file" hidden onChange={loadKeyFile}/></label>
      <span>{keyReady ? "Key loaded ✓" : "No key loaded"}</span></div>
      <div className="row"><input type="password" placeholder="Backup password (optional, for protected backup)" value={backupPw} onChange={e=>setBackupPw(e.target.value)}/>
      <button onClick={downloadProtectedBackup}>Download password-protected backup</button></div>
      <p><small>Protected backups use PBKDF2-HMAC-SHA256 (250,000 iterations) + AES-256-GCM. The password is used only in this moment — it is never stored. To import a protected backup: type the password, then choose the backup file.</small></p>
      <p><small>Recovery limitation: lose the backup file and the encrypted metadata is unrecoverable — by design. On-chain status/history are unaffected.</small></p>
    </section>

    <section className="card"><h2>2. Create your identity (encrypted)</h2>
      <form onSubmit={register}>
        <input required placeholder="Full name" value={form.fullName} onChange={e=>setForm({...form,fullName:e.target.value})}/>
        <input required type="email" placeholder="Email" value={form.email} onChange={e=>setForm({...form,email:e.target.value})}/>
        <input required placeholder="Country" value={form.country} onChange={e=>setForm({...form,country:e.target.value})}/>
        <select value={form.docType} onChange={e=>setForm({...form,docType:e.target.value})}><option>Passport</option><option>National ID</option><option>Driving Licence</option></select>
        <input required placeholder="Document number (hashed locally, never stored raw)" value={form.docNumber} onChange={e=>setForm({...form,docNumber:e.target.value})}/>
        <button disabled={busy==="register"}>{busy==="register" ? "Encrypting & uploading…" : onChain ? "Encrypt + Register (on-chain tx)" : "Encrypt + Register (demo)"}</button>
      </form>
      {!proxyConfigured() && onChain && <p><small>No IPFS proxy configured (VITE_IPFS_PROXY_URL) — on-chain registration will stop rather than upload plaintext or skip IPFS.</small></p>}
    </section>

    <section className="card"><h2>3. Your profile & DID</h2>
      {!shown ? <p>No identity loaded yet. Connect your wallet — an existing identity is restored automatically from the contract + IPFS.</p> : <>
        <p><b>{shown.fullName}</b>{shown.email ? ` · ${shown.email}` : ""}</p>
        <p>Status: <span className={"badge "+(shown.status||"").toLowerCase()}>{shown.status}</span></p>
        <p className="mono">DID: {did}</p>
        <p className="mono">IPFS CID: {shown.ipfsCid}</p>
        <p className="mono">Ciphertext hash: {String(shown.metadataHash||"").slice(0,26)}…</p>
        <div className="row"><button onClick={()=>download(didDocument(account, chainId||1), "did-document.json")}>Download DID Document</button>
        <button onClick={async()=>{ try { const r = await resolveDID(did, onChain ? await browserProvider() : null); download(r, "did-resolution.json"); } catch(e){ setMsg("DID resolution failed: " + e.message); } }}>Resolve DID (local resolver)</button></div>
      </>}
    </section>

    <section className="card"><h2>4. Verification history</h2>
      {!history.length ? <p>No events yet.</p> : <ul className="timeline">{(onChain ? history : history.slice(0, demoVisible)).map((h,i)=><li key={i}><b>{h.status}</b> — {h.note}<br/><small>{new Date(h.at).toLocaleString()} · by {String(h.by).slice(0,12)}…</small></li>)}</ul>}
      {onChain && chainHist.length < histTotal && <div className="row"><button onClick={()=>loadHistoryPage(account, chainHist.length)}>Load more history ({chainHist.length} of {histTotal})</button></div>}
      {!onChain && demoVisible < history.length && <div className="row"><button onClick={()=>setDemoVisible(v=>v+PAGE)}>Load more history ({demoVisible} of {history.length})</button></div>}
    </section>

    <section className="card"><h2>5. Check a Verifiable Credential</h2>
      <p>Paste a credential issued to you by a verifier. <b>Signature validity</b> and <b>complete trust</b> are reported separately: trust additionally requires on-chain status <b>Active</b> (Unknown/Revoked = not trusted) and the on-chain issuer/subject matching the credential and its signature.</p>
      <textarea rows={5} style={{width:"100%"}} placeholder='{"@context": …}' value={vcText} onChange={e=>setVcText(e.target.value)}/>
      <div className="row"><button onClick={checkVC}>Verify credential</button></div>{vcResult && <p>{vcResult}</p>}
    </section>
  </>);
}
