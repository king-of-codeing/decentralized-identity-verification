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
  const [vcText, setVcText] = useState(""); const [vcResult, setVcResult] = useState(null);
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
      setVcResult(r);
    } catch (e) { setVcResult({ error: e.message }); }
  }

  const shown = profile || (locked ? { fullName: "(encrypted — import key to view)", ipfsCid: locked.ipfsCid, metadataHash: locked.metadataHash, status: locked.status } : null);

  // The single recommended next action, derived from real state only.
  const next = !account
    ? { title: "Connect your wallet", text: "Your wallet is your identity. Connect MetaMask on Sepolia to begin.", action: null }
    : !keyReady
    ? { title: "Load your encryption key", text: "Generate a new key (a backup file downloads automatically) or import an existing backup. Nothing is uploaded before it is encrypted.", action: "key" }
    : !shown
    ? { title: "Create your encrypted identity", text: "Fill in your details below. They are encrypted in this browser before anything leaves it.", action: "create" }
    : shown.status === "Pending"
    ? { title: "Waiting for a verifier", text: "Your identity is registered and pending. An authorised verifier must verify it before credentials can be issued.", action: null }
    : shown.status === "Verified"
    ? { title: "Identity verified", text: "Your identity is verified on-chain. Verifiers can now issue credentials to your DID.", action: null }
    : { title: "Identity " + (shown.status || "").toLowerCase(), text: "Your current on-chain status is shown in your profile below.", action: null };

  const stepState = (n) => { // 1 key, 2 details, 3 register
    if (n === 1) return keyReady ? "done" : "now";
    if (n === 2) return shown ? "done" : keyReady ? "now" : "";
    return shown ? "done" : "";
  };

  return (<>
    <div className="next-action">
      <div className="na-text"><b>Next: {next.title}</b><span>{next.text}</span></div>
      {next.action === "key" && <a href="#key-management"><button className="primary">Go to key &amp; recovery</button></a>}
      {next.action === "create" && <a href="#create-identity"><button className="primary">Create encrypted identity</button></a>}
    </div>

    <section className="section" id="create-identity">
      <h2>Create your identity</h2>
      <p className="lede">Your details are encrypted with AES-256-GCM in this browser, the ciphertext is stored on IPFS, and only its hash and your status are recorded on Ethereum.</p>
      <div className="steps" aria-hidden="true">
        <div className={"step " + stepState(1)}><span className="n">{stepState(1) === "done" ? "✓" : "1"}</span> Encryption key<span className="sep"></span></div>
        <div className={"step " + stepState(2)}><span className="n">{stepState(2) === "done" ? "✓" : "2"}</span> Your details<span className="sep"></span></div>
        <div className={"step " + stepState(3)}><span className="n">{stepState(3) === "done" ? "✓" : "3"}</span> Encrypt &amp; register</div>
      </div>
      <form onSubmit={register}>
        <div className="form-grid">
          <div className="field"><label htmlFor="f-name">Full name</label><input id="f-name" required placeholder="e.g. Asha Kumar" value={form.fullName} onChange={e=>setForm({...form,fullName:e.target.value})}/></div>
          <div className="field"><label htmlFor="f-email">Email</label><input id="f-email" required type="email" placeholder="you@example.com" value={form.email} onChange={e=>setForm({...form,email:e.target.value})}/></div>
          <div className="field"><label htmlFor="f-country">Country</label><input id="f-country" required placeholder="e.g. India" value={form.country} onChange={e=>setForm({...form,country:e.target.value})}/></div>
          <div className="field"><label htmlFor="f-doctype">Document type</label><select id="f-doctype" value={form.docType} onChange={e=>setForm({...form,docType:e.target.value})}><option>Passport</option><option>National ID</option><option>Driving Licence</option></select></div>
        </div>
        <div className="field"><label htmlFor="f-docnum">Document number</label><input id="f-docnum" required placeholder="Document number" value={form.docNumber} onChange={e=>setForm({...form,docNumber:e.target.value})}/><div className="hint">Hashed locally in your browser. The number itself is never stored or sent anywhere.</div></div>
        <div className="row"><button className="primary" disabled={busy==="register"}>{busy==="register" ? "Working — follow the prompts in MetaMask…" : onChain ? "Create encrypted identity" : "Create encrypted identity (demo)"}</button></div>
      </form>
      {!proxyConfigured() && onChain && <p><small>No IPFS proxy configured (VITE_IPFS_PROXY_URL) — on-chain registration will stop rather than upload plaintext or skip IPFS.</small></p>}
    </section>

    <section className="section">
      <h2>Your profile</h2>
      {!shown ? <div className="empty">No identity loaded yet. Connect your wallet — an existing identity is restored automatically from the contract and IPFS.</div> : <>
        <p className="profile-name">{shown.fullName}</p>
        <dl className="kv">
          <dt>Status</dt><dd><span className={"badge "+(shown.status||"").toLowerCase()}>{shown.status}</span></dd>
          {shown.email ? <><dt>Email</dt><dd>{shown.email}</dd></> : null}
          {shown.country ? <><dt>Country</dt><dd>{shown.country}</dd></> : null}
          <dt>Your DID</dt><dd className="mono">{did}</dd>
          <dt>IPFS CID</dt><dd className="mono">{shown.ipfsCid}</dd>
          <dt>Ciphertext hash</dt><dd className="mono">{String(shown.metadataHash||"").slice(0,26)}…</dd>
        </dl>
        <div className="row"><button onClick={()=>download(didDocument(account, chainId||1), "did-document.json")}>Download DID document</button>
        <button onClick={async()=>{ try { const r = await resolveDID(did, onChain ? await browserProvider() : null); download(r, "did-resolution.json"); } catch(e){ setMsg("DID resolution failed: " + e.message); } }}>Resolve DID (local resolver)</button></div>
      </>}
    </section>

    <section className="section">
      <h2>Verification history</h2>
      {!history.length ? <div className="empty">No events yet. Registration, verification, and revocation events will appear here.</div> : <ul className="history">{(onChain ? history : history.slice(0, demoVisible)).map((h,i)=><li key={i}><span className="h-status">{h.status}</span><span className="h-note">{h.note}</span><span className="h-meta">{new Date(h.at).toLocaleString()} · by {String(h.by).slice(0,12)}…</span></li>)}</ul>}
      {onChain && chainHist.length < histTotal && <div className="row"><button onClick={()=>loadHistoryPage(account, chainHist.length)}>Load more history ({chainHist.length} of {histTotal})</button></div>}
      {!onChain && demoVisible < history.length && <div className="row"><button onClick={()=>setDemoVisible(v=>v+PAGE)}>Load more history ({demoVisible} of {history.length})</button></div>}
    </section>

    <section className="section">
      <h2>Check a credential</h2>
      <p className="lede">Paste a Verifiable Credential issued to you. Two different questions are answered separately: <b>is the signature valid?</b> and <b>should this credential be trusted?</b> Trust also requires the on-chain status to be Active — Unknown or Revoked credentials are not trusted, however good the signature is — and the on-chain issuer and subject must match the credential.</p>
      <textarea rows={5} placeholder='{"@context": …}' value={vcText} onChange={e=>setVcText(e.target.value)}/>
      <div className="row"><button className="primary" onClick={checkVC}>Verify credential</button></div>
      {vcResult && (vcResult.error
        ? <div className="trust untrusted"><div className="verdict">Could not check this credential</div><div className="reasons">{vcResult.error}</div></div>
        : <div className={"trust " + (vcResult.trusted ? "trusted" : "untrusted")}>
            <div className="verdict">{vcResult.trusted ? "Trusted credential" : "Not trusted"}</div>
            <div className="checks">
              <div className="check"><span className="k">Signature</span><span className={"v " + (vcResult.signatureValid ? "good" : "bad")}>{vcResult.signatureValid ? "Valid" : "Invalid"}</span></div>
              <div className="check"><span className="k">On-chain status</span><span className={"v " + (vcResult.onChain?.status === "Active" ? "good" : vcResult.onChain ? "bad" : "neutral")}>{vcResult.onChain ? vcResult.onChain.status : "Not checked (no contract)"}</span></div>
              <div className="check"><span className="k">Issuer matches signature &amp; chain record</span><span className={"v " + (vcResult.checks?.onChainIssuerMatchesRecovered && vcResult.checks?.onChainIssuerMatchesCredential ? "good" : "bad")}>{vcResult.checks?.onChainIssuerMatchesRecovered && vcResult.checks?.onChainIssuerMatchesCredential ? "Match" : "Mismatch / unverifiable"}</span></div>
              <div className="check"><span className="k">Subject matches chain record</span><span className={"v " + (vcResult.checks?.onChainSubjectMatchesCredential ? "good" : "bad")}>{vcResult.checks?.onChainSubjectMatchesCredential ? "Match" : "Mismatch / unverifiable"}</span></div>
              <div className="check"><span className="k">Not expired</span><span className={"v " + (vcResult.checks?.notExpired ? "good" : "bad")}>{vcResult.checks?.notExpired ? "Within validity" : "Expired or no expiry set"}</span></div>
            </div>
            {vcResult.reasons?.length > 0 && <div className="reasons">{vcResult.reasons.join(" · ")}</div>}
          </div>)}
    </section>

    <details className="disclosure" id="key-management" open={!keyReady}>
      <summary>Encryption key &amp; recovery <span className="chev">›</span></summary>
      <div className="body">
        <p>Your identity metadata is encrypted with <b>AES-256-GCM</b> in your browser before upload. The key is held <b>only in this page's memory</b> — never in local or session storage — so you need a backup file to restore access on another device or after closing this tab.</p>
        <p><span className="key-state"><span className={"dot " + (keyReady ? "on" : "warn")}></span>{keyReady ? "Key loaded in memory" : "No key loaded"}</span></p>
        <div className="row"><button className="primary" onClick={makeKey}>Generate key + download backup</button>
        <label className="filebtn">Import recovery key<input type="file" hidden onChange={loadKeyFile}/></label></div>
        <h3>Password-protected backup</h3>
        <p>Optionally, protect the backup with a password (PBKDF2-HMAC-SHA256, 250,000 iterations + AES-256-GCM). The password is used only in this moment and never stored. To import a protected backup later: type the password here first, then choose the backup file above.</p>
        <div className="row"><input type="password" style={{maxWidth:320}} placeholder="Backup password" value={backupPw} onChange={e=>setBackupPw(e.target.value)}/>
        <button onClick={downloadProtectedBackup}>Download password-protected backup</button></div>
        <p><small><b>Recovery limitation:</b> either backup restores access — the plain key file on its own, or the protected backup file plus its password. Lose both the file and (where applicable) the password, and the encrypted metadata is unrecoverable — by design. Your on-chain status and history are unaffected.</small></p>
      </div>
    </details>
  </>);
}
