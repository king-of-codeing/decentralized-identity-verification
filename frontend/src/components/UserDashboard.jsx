import { useEffect, useRef, useState } from "react";
import { uploadEncryptedEnvelope, fetchFromIPFS, proxyConfigured } from "../lib/ipfs";
import { generateKey, importKey, hasKey, forgetKey, encryptPayload, decryptPayload, sha256Hex, exportKeyWithPassword, importKeyWithPassword } from "../lib/crypto";
import { hasContract, writeContract, readContract, browserProvider, walletSigner, STATUS } from "../lib/contract";
import { didForAddress, didDocument, resolveDID } from "../lib/did";
import { verifyCredentialTrust } from "../lib/vc";
import { Addr, StatusPill, Progress, humanErr, Collapsible, CopyBtn } from "./ui.jsx";
import TrustVerdict from "./TrustVerdict.jsx";

const demoKey = (acct) => "did-demo-envelope-" + (acct || "").toLowerCase();
function download(obj, name, type = "application/json") { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([typeof obj === "string" ? obj : JSON.stringify(obj, null, 2)], { type })); a.download = name; a.click(); }

const REG_STAGES = [
  { key: "encrypt", label: "Encrypting" },
  { key: "upload", label: "Uploading to IPFS" },
  { key: "confirm", label: "Confirm in wallet" },
  { key: "pending", label: "Pending on-chain" },
  { key: "confirmed", label: "Confirmed" },
];

export default function UserDashboard({ account, chainId, profile, setProfile, history, setHistory, setMsg }) {
  const [form, setForm] = useState({ fullName:"", email:"", country:"", docType:"Passport", docNumber:"" });
  const [busy, setBusy] = useState(""); const [keyReady, setKeyReady] = useState(hasKey());
  const [envelope, setEnvelope] = useState(null); const [locked, setLocked] = useState(null); // {cid,status} when metadata can't be decrypted yet
  const [vcText, setVcText] = useState(""); const [vcResult, setVcResult] = useState(null); const [vcParsed, setVcParsed] = useState(null);
  const [backupPw, setBackupPw] = useState("");
  const [restoreState, setRestoreState] = useState("idle"); // idle | loading | error | done
  const [fetchError, setFetchError] = useState(null); // { pub, detail }
  const [prog, setProg] = useState(null); // { active, done, failed, txHash, detail }
  const [keyAlert, setKeyAlert] = useState(false);
  const [keyOpen, setKeyOpen] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const PAGE = 5; const [chainHist, setChainHist] = useState([]); const [histTotal, setHistTotal] = useState(0); const [demoVisible, setDemoVisible] = useState(PAGE);
  const prevAccount = useRef("");
  const onChain = hasContract();
  const did = account ? didForAddress(account, chainId || 1) : "";
  const wrongNetwork = Boolean(account && onChain && chainId && chainId !== 11155111);

  // Wallet change: drop the previous wallet's key + personal data from memory.
  useEffect(() => {
    if (prevAccount.current && account && prevAccount.current !== account) { forgetKey(); setKeyReady(false); setProfile(null); setHistory([]); setEnvelope(null); setLocked(null); setFetchError(null); setMsg("Wallet changed — previous profile and encryption key cleared from memory."); }
    prevAccount.current = account || prevAccount.current;
  }, [account]);

  // PROFILE PERSISTENCE: on connect, restore from chain -> IPFS -> decrypt.
  useEffect(() => { if (account && onChain) restoreFromChain(); }, [account, onChain]);

  async function restoreFromChain() {
    setRestoreState("loading"); setFetchError(null);
    try {
      const c = await readContract(); const idn = await c.getIdentity(account);
      if (!idn.exists) { setRestoreState("idle"); setMsg("Connected. No on-chain identity found for this wallet yet — register below."); return; }
      await loadHistoryPage(account, 0, true);
      const pub = { ipfsCid: idn.ipfsCid, metadataHash: idn.metadataHash, status: STATUS[Number(idn.status)] };
      let env = null;
      try { env = await fetchFromIPFS(idn.ipfsCid); }
      catch (e) {
        // One message for this condition: the error card below (with Retry) is the
        // only surface. No global message, no Next panel.
        setFetchError({ pub, detail: e.message }); setRestoreState("error"); setMsg(""); return;
      }
      setEnvelope(env);
      if (hasKey()) { try { const data = await decryptPayload(env); setProfile({ ...pub, fullName: data.name, email: data.email, country: data.country }); setLocked(null); setRestoreState("done"); setMsg("Profile restored from chain + IPFS and decrypted ✓"); return; } catch { /* fall through to locked */ } }
      // Locked state: fetched fine, awaiting the key. Its wording lives in the Next panel.
      setLocked(pub); setProfile(null); setRestoreState("done"); setMsg("");
    } catch (e) { setRestoreState("idle"); setMsg("Restore failed: " + (e.reason || e.message)); }
  }

  async function loadHistoryPage(acct, offset, reset = false) {
    const c = await readContract();
    const [page, total] = await c.getHistoryPaginated(acct, offset, PAGE);
    const mapped = [...page].map(r => ({ status: STATUS[Number(r.status)], note: r.note, by: r.verifier, at: new Date(Number(r.timestamp) * 1000).toISOString() }));
    setHistTotal(Number(total));
    setChainHist(prev => { const next = reset ? mapped : [...prev, ...mapped]; setHistory([...next].reverse()); return next; });
  }

  async function makeKey() { const raw = await generateKey(); setKeyReady(true); download(raw, "identity-encryption-key-BACKUP.txt", "text/plain"); setKeyAlert(true); }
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
      if (envelope) { const data = await decryptPayload(envelope); setProfile(p => ({ ...(locked || fetchError?.pub || p || {}), fullName: data.name, email: data.email, country: data.country })); setLocked(null); setFetchError(null); setMsg("Key imported — profile decrypted ✓"); }
      else if (!onChain) { const raw = localStorage.getItem(demoKey(account)); if (raw) { const env = JSON.parse(raw); const data = await decryptPayload(env); setProfile({ fullName: data.name, email: data.email, country: data.country, ipfsCid: "demo-local", status: "Pending" }); setMsg("Demo profile decrypted from local ciphertext ✓"); } }
      else setMsg("Key imported. Restoring…"), restoreFromChain();
    } catch (err) { setMsg("Key/decryption failed: " + err.message + " (wrong key files fail on purpose — AES-GCM authentication)"); }
  }

  async function register(e) {
    e.preventDefault(); if (!account) return setMsg("Connect your wallet first.");
    if (!hasKey()) return setMsg("Generate (or import) your encryption key first — your identity is encrypted before anything is uploaded.");
    setBusy("register"); setMsg("");
    const done = []; let stage = "encrypt"; let txHash = null;
    setProg({ active: stage, done: [], failed: null, txHash: null, detail: "" });
    const advance = (nextStage) => { done.push(stage); stage = nextStage; setProg({ active: stage, done: [...done], failed: null, txHash, detail: "" }); };
    try {
      const docHash = await sha256Hex(form.docNumber);
      const payload = { name: form.fullName, email: form.email, country: form.country, docType: form.docType, docHash, wallet: account, createdAt: new Date().toISOString() };
      const env = await encryptPayload(payload, did); setEnvelope(env);
      const metadataHash = "0x" + await sha256Hex(env.ciphertext);
      advance("upload");
      if (onChain) {
        const up = await uploadEncryptedEnvelope(env, await walletSigner());
        if (!up.cid) throw new Error(up.note || "IPFS upload unavailable in on-chain mode without a proxy.");
        advance("confirm");
        const c = await writeContract();
        const tx = await c.registerIdentity(up.cid, metadataHash); txHash = tx.hash;
        advance("pending");
        await tx.wait();
        done.push("pending"); setProg({ active: null, done: [...done, "confirmed"], failed: null, txHash, detail: "" });
        setMsg(`Registered on-chain ✓ Encrypted metadata on IPFS (${up.mode}): ${up.cid}`); await restoreFromChain();
      } else {
        localStorage.setItem(demoKey(account), JSON.stringify(env)); // ciphertext ONLY - keys are never persisted
        setProg(null); // demo mode has no IPFS upload or transaction - no progress stages apply
        setProfile({ fullName: form.fullName, email: form.email, country: form.country, ipfsCid: "demo-local (ciphertext in local storage)", metadataHash, status: "Pending" });
        setHistory(h => [{ status: "Pending", note: "Identity registered (demo, encrypted)", by: account, at: new Date().toISOString() }, ...h]);
        setMsg("Registered in DEMO mode — payload was encrypted, but no IPFS upload or blockchain transaction happened (no proxy/contract configured).");
      }
    } catch (err) { const h = humanErr(err); setProg({ active: null, done: [...done], failed: stage, txHash, detail: h.detail }); setMsg(h.plain); }
    setBusy("");
  }

  async function checkVC() {
    try { const vc = JSON.parse(vcText); setVcParsed(vc);
      const r = await verifyCredentialTrust(vc, onChain ? await readContract() : null);
      setVcResult(r);
    } catch (e) { setVcParsed(null); setVcResult({ error: e.message }); }
  }

  const shown = profile || (locked ? { fullName: "(encrypted — import key to view)", ipfsCid: locked.ipfsCid, metadataHash: locked.metadataHash, status: locked.status } : null)
    || (fetchError ? { fullName: "(encrypted profile not loaded)", ipfsCid: fetchError.pub.ipfsCid, metadataHash: fetchError.pub.metadataHash, status: fetchError.pub.status } : null);
  const registered = Boolean(shown);
  const decrypted = Boolean(profile?.fullName && !locked);

  // Next panel: text only, derived from real state, and hidden when the thing it
  // points at is already on screen (the create form) or replaced by the error card.
  const next = fetchError ? null
    : wrongNetwork ? { kind: "panel", title: "Switch to Sepolia", text: `Your wallet is on chain ${chainId}. This app only works on Sepolia (11155111) — switch networks in MetaMask to continue.` }
    : restoreState === "loading" && !shown ? { kind: "panel", title: "Checking for your identity", text: "Reading the contract for an identity registered to this wallet…" }
    : !shown ? null
    : locked ? { kind: "panel", title: "Import your recovery key to view your profile", text: "Your identity is on-chain and your encrypted profile was fetched. Only your key can decrypt it — use the key panel below." }
    : shown.status === "Pending" ? { kind: "panel", title: "Waiting for a verifier", text: "Your identity is registered and pending. An authorised verifier must verify it before credentials can be issued." }
    : shown.status === "Verified" ? null
    : { kind: "panel", title: "Identity " + (shown.status || "").toLowerCase(), text: "Your current on-chain status is shown in your profile below." };

  const stepState = (n) => { // 1 key, 2 details, 3 register — done / now / upcoming, in order
    if (n === 1) return keyReady ? "done" : "now";
    if (n === 2) return shown ? "done" : keyReady ? "now" : "";
    return shown ? "done" : busy === "register" ? "now" : "";
  };

  const progRunning = Boolean(prog && (prog.active || prog.failed));
  const createForm = (<>
      {!(progRunning || (prog && prog.done.includes("confirmed"))) && <div className="steps" aria-hidden="true">
        <div className={"step " + stepState(1)}><span className="n">{stepState(1) === "done" ? "✓" : "1"}</span> Encryption key<span className="sep"></span></div>
        <div className={"step " + stepState(2)}><span className="n">{stepState(2) === "done" ? "✓" : "2"}</span> Your details<span className="sep"></span></div>
        <div className={"step " + stepState(3)}><span className="n">{stepState(3) === "done" ? "✓" : "3"}</span> Encrypt &amp; register</div>
      </div>}
      {progRunning || (prog && prog.done.includes("confirmed")) ? (<>
        <Progress stages={REG_STAGES} active={prog.active} done={prog.done} failed={prog.failed} txHash={prog.txHash} title="Registration progress" />
        {prog.failed && <div className="row"><button onClick={() => setProg(null)}>Edit details and try again</button></div>}
        {prog.failed && prog.detail && <details className="disclosure" style={{marginTop:12}}><summary style={{fontSize:14, padding:"10px 16px"}}>Show details <span className="chev">›</span></summary><div className="body"><p style={{fontFamily:"IBM Plex Mono, monospace", fontSize:12}}>{prog.detail}</p></div></details>}
      </>) : (<>
      <form onSubmit={register}>
        <div className="form-grid">
          <div className="field"><label htmlFor="f-name">Full name</label><input id="f-name" required placeholder="e.g. Asha Kumar" value={form.fullName} onChange={e=>setForm({...form,fullName:e.target.value})}/></div>
          <div className="field"><label htmlFor="f-email">Email</label><input id="f-email" required type="email" placeholder="you@example.com" value={form.email} onChange={e=>setForm({...form,email:e.target.value})}/></div>
          <div className="field"><label htmlFor="f-country">Country</label><input id="f-country" required placeholder="e.g. India" value={form.country} onChange={e=>setForm({...form,country:e.target.value})}/></div>
          <div className="field"><label htmlFor="f-doctype">Document type</label><select id="f-doctype" value={form.docType} onChange={e=>setForm({...form,docType:e.target.value})}><option>Passport</option><option>National ID</option><option>Driving Licence</option></select></div>
        </div>
        <div className="field"><label htmlFor="f-docnum">Document number</label><input id="f-docnum" required placeholder="Document number" value={form.docNumber} onChange={e=>setForm({...form,docNumber:e.target.value})}/><div className="hint">Hashed locally in your browser. The number itself is never stored or sent anywhere.</div></div>
        <div className="row"><button className="primary" disabled={busy==="register"}>{onChain ? "Create encrypted identity" : "Create encrypted identity (demo)"}</button></div>
      </form>
      {!proxyConfigured() && onChain && <p><small>No IPFS proxy configured (VITE_IPFS_PROXY_URL) — on-chain registration will stop rather than upload plaintext or skip IPFS.</small></p>}
      </>)}
  </>);

  const keyPanel = (
    <div className="collapse" id="key-management">
      <div className="collapse-head">
        <span className="key-title">Encryption key &amp; recovery</span>
        <span className="key-head-status"><span className={"dot " + (keyReady ? "on" : "warn")}></span>{keyReady ? "Key loaded" : "No key loaded"}</span>
        {keyReady
          ? <button onClick={() => { setKeyOpen(true); document.getElementById("key-management")?.scrollIntoView({ behavior: "smooth", block: "start" }); }}>Download backup</button>
          : <label className={"filebtn" + (locked ? " primary" : "")}>Import recovery key<input type="file" hidden onChange={loadKeyFile}/></label>}
        <button type="button" className="key-chev" aria-expanded={keyOpen} aria-label="Toggle key panel" onClick={() => setKeyOpen(o => !o)}><span className={"chev" + (keyOpen ? " open" : "")} aria-hidden="true">›</span></button>
      </div>
      <p className="key-warn-line">If you lose your key backup, your encrypted profile cannot be recovered — by design.</p>
      {keyOpen && <div className="collapse-body">
        {!keyReady && <div className="row" style={{marginTop:0}}><label className="filebtn">Import recovery key<input type="file" hidden onChange={loadKeyFile}/></label></div>}
        {confirmReplace
          ? <div className="error-card" style={{marginTop:0}}><div className="ec-title">Replace the loaded key?</div>
            <p>A key is already loaded in this page. Generating a new key replaces it — profiles encrypted with the old key can only be decrypted with the old key's backup.</p>
            <div className="row"><button className="danger" onClick={() => { setConfirmReplace(false); makeKey(); }}>Generate new key anyway</button><button className="ghost" onClick={() => setConfirmReplace(false)}>Cancel</button></div></div>
          : <div className="row" style={{marginTop:0}}><button onClick={() => keyReady ? setConfirmReplace(true) : makeKey()}>Generate key + download backup</button></div>}
        <h3>Password-protected backup</h3>
        <p>Protect the backup with a password instead of storing the plain key file. To import a protected backup later: type the password here first, then use “Import recovery key” above.</p>
        <div className="row"><input type="password" style={{maxWidth:320}} placeholder="Backup password" value={backupPw} onChange={e=>setBackupPw(e.target.value)}/>
        <button onClick={downloadProtectedBackup}>Download password-protected backup</button></div>
        <Collapsible small title="How this works">
          <p>Your identity metadata is encrypted with <b>AES-256-GCM</b> in your browser before upload. The key is held <b>only in this page's memory</b> — never in local or session storage — so you need a backup file to restore access on another device or after closing this tab.</p>
          <p>The password-protected backup uses PBKDF2-HMAC-SHA256 (250,000 iterations) + AES-256-GCM. The password is used only in that moment and never stored.</p>
          <p><b>Recovery limitation:</b> either backup restores access — the plain key file on its own, or the protected backup file plus its password. Lose both the file and (where applicable) the password, and the encrypted metadata is unrecoverable. Your on-chain status and history are unaffected.</p>
        </Collapsible>
      </div>}
    </div>
  );

  return (<>
    {keyAlert && <div className="alert-warn" role="alert"><div><b>Back up your key.</b> Your encryption key was generated and downloaded as a backup file. Keep it somewhere safe — if you lose it, your encrypted IPFS metadata can never be decrypted. The key itself lives only in this page's memory and is not stored anywhere.</div><button className="dismiss" onClick={() => setKeyAlert(false)}>Dismiss</button></div>}

    {next?.kind === "panel" && <div className="next-action"><div className="na-text"><b>Next: {next.title}</b><span>{next.text}</span></div></div>}

    {fetchError && <div className="error-card" role="alert">
      <div className="ec-title">Couldn't load your encrypted profile.</div>
      <p>Your identity was found on-chain, but fetching the encrypted profile from IPFS failed. Your identity and status are unaffected.</p>
      <div className="row"><button className="primary" onClick={restoreFromChain}>Retry</button></div>
      <details><summary>Show details</summary><pre>{fetchError.detail}</pre></details>
    </div>}

    {!registered && restoreState !== "loading" && <section className="section" id="create-identity">
      <h2>Create your identity</h2>
      <p className="lede">Your details are encrypted with AES-256-GCM in this browser, the ciphertext is stored on IPFS, and only its hash and your status are recorded on Ethereum.</p>
      {createForm}
    </section>}

    {(shown || restoreState === "loading") && <section className="section">
      <h2>Your profile</h2>
      {restoreState === "loading" && !shown
        ? <div className="skeleton" aria-label="Loading profile"><div className="sk w40"></div><div className="sk w70"></div><div className="sk"></div><div className="sk w70"></div></div>
        : <>
        <div className="idcard">
          <div className="ic-top"><span className="ic-name">{decrypted ? shown.fullName : locked ? "Profile locked" : "Profile unavailable"}</span><StatusPill status={shown.status} large /></div>
          {decrypted && shown.status === "Verified" && <p className="ic-sub">Verifiers can now issue credentials to your DID.</p>}
          {locked && <p className="ic-sub">Your encrypted profile was fetched from IPFS. Import your recovery key to decrypt it.</p>}
          {fetchError && <p className="ic-sub">Your identity is on-chain, but the encrypted profile couldn't be fetched — use Retry above.</p>}
          <div className="ic-did"><span>Your DID</span><span className="mono-nb">{did.length > 30 ? did.slice(0, 18) + "…" + did.slice(-10) : did}</span><CopyBtn value={did} label="Copy DID" /></div>
          <Collapsible small title="Technical details">
            <dl className="kv">
              {decrypted && shown.email ? <><dt>Email</dt><dd>{shown.email}</dd></> : null}
              {decrypted && shown.country ? <><dt>Country</dt><dd>{shown.country}</dd></> : null}
              <dt>IPFS CID</dt><dd><Addr value={shown.ipfsCid} head={14} tail={10} /></dd>
              <dt>Ciphertext hash</dt><dd><Addr value={shown.metadataHash} head={14} tail={10} /></dd>
            </dl>
            <div className="row"><button onClick={()=>download(didDocument(account, chainId||1), "did-document.json")}>Download DID document</button>
            <button onClick={async()=>{ try { const r = await resolveDID(did, onChain ? await browserProvider() : null); download(r, "did-resolution.json"); } catch(e){ setMsg("DID resolution failed: " + e.message); } }}>Resolve DID (local resolver)</button></div>
          </Collapsible>
        </div>
      </>}
      {registered && <Collapsible title="Re-register identity">
        <p>This wallet already has an identity. The contract does not allow a second registration for the same wallet, so submitting this form will fail on-chain — it is kept here only because re-registration was requested as an option. Your existing identity is not changed by opening this.</p>
        {createForm}
      </Collapsible>}
    </section>}

    {registered && !keyReady && keyPanel}

    <section className="section">
      <h2>Verification history</h2>
      {!history.length ? <p className="empty-line">No activity yet.</p> : <ul className="history">{(onChain ? history : history.slice(0, demoVisible)).map((h,i)=><li key={i}><span className="h-status"><StatusPill status={h.status} /></span><span className="h-note">{h.note}</span><span className="h-meta">{new Date(h.at).toLocaleString()} · by {String(h.by).slice(0,12)}…</span></li>)}</ul>}
      {onChain && chainHist.length < histTotal && <div className="row"><button onClick={()=>loadHistoryPage(account, chainHist.length)}>Load more history ({chainHist.length} of {histTotal})</button></div>}
      {!onChain && demoVisible < history.length && <div className="row"><button onClick={()=>setDemoVisible(v=>v+PAGE)}>Load more history ({demoVisible} of {history.length})</button></div>}
    </section>

    <section className="section">
      <h2>Check a credential</h2>
      <p className="lede">Paste a Verifiable Credential to check its signature and its on-chain trust.</p>
      <Collapsible small title="How trust is decided">
        <p>Two different questions are answered separately: <b>is the signature valid?</b> and <b>should this credential be trusted?</b> Trust also requires the on-chain status to be Active — Unknown or Revoked credentials are not trusted, however good the signature is — and the on-chain issuer and subject must match the credential.</p>
      </Collapsible>
      <textarea rows={5} placeholder='{"@context": …}' value={vcText} onChange={e=>setVcText(e.target.value)} style={{marginTop:16}}/>
      <div className="row"><button onClick={checkVC} disabled={!vcText.trim()}>Verify credential</button></div>
      {vcResult && <TrustVerdict vc={vcParsed} result={vcResult} />}
    </section>

    {!(registered && !keyReady) && keyPanel}
  </>);
}
