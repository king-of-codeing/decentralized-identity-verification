import { useEffect, useRef, useState } from "react";
import { uploadEncryptedEnvelope, fetchFromIPFS, proxyConfigured } from "../lib/ipfs";
import { generateKey, importKey, hasKey, forgetKey, encryptPayload, decryptPayload, sha256Hex, exportKeyWithPassword, importKeyWithPassword } from "../lib/crypto";
import { hasContract, writeContract, readContract, browserProvider, walletSigner, STATUS } from "../lib/contract";
import { didForAddress, didDocument, resolveDID } from "../lib/did";
import { verifyCredentialTrust } from "../lib/vc";
import { Addr, StatusPill, Progress, humanErr } from "./ui.jsx";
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
        // Situation 2 of 3: identity exists on-chain, but the encrypted profile could not be fetched.
        setFetchError({ pub, detail: e.message }); setRestoreState("error");
        setMsg("Identity found on-chain."); return;
      }
      setEnvelope(env);
      if (hasKey()) { try { const data = await decryptPayload(env); setProfile({ ...pub, fullName: data.name, email: data.email, country: data.country }); setLocked(null); setRestoreState("done"); setMsg("Identity found on-chain — profile restored and decrypted ✓"); return; } catch { /* fall through to locked */ } }
      // Situation 3 of 3: fetched fine, but locked until the key is imported.
      setLocked(pub); setProfile(null); setRestoreState("done"); setMsg("Identity found on-chain. Import your recovery key to view your profile.");
    } catch (e) { setRestoreState("idle"); setMsg("Restore failed: " + (e.reason || e.message)); }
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
        const c = await writeContract(); setMsg("Confirm the registration transaction in MetaMask…");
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

  // The single recommended next action, derived from real state only — never contradicts the page.
  const next = !account
    ? { kind: "panel", title: "Connect your wallet", text: "Your wallet is your identity. Connect MetaMask on Sepolia to begin.", action: null }
    : wrongNetwork
    ? { kind: "panel", title: "Switch to Sepolia", text: `Your wallet is on chain ${chainId}. This app only works on Sepolia (11155111).`, action: "switch" }
    : restoreState === "loading" && !shown
    ? { kind: "panel", title: "Checking for your identity", text: "Reading the contract for an identity registered to this wallet…", action: null }
    : fetchError
    ? { kind: "panel", title: "Your identity exists, but the profile didn't load", text: "Your on-chain identity was found. The encrypted profile couldn't be fetched — retry below.", action: null }
    : !shown && !keyReady
    ? { kind: "panel", title: "Load your encryption key", text: "Generate a new key (a backup file downloads automatically) or import an existing backup. Nothing is uploaded before it is encrypted.", action: "key" }
    : !shown
    ? { kind: "panel", title: "Create your encrypted identity", text: "Fill in your details below. They are encrypted in this browser before anything leaves it.", action: "create" }
    : locked
    ? { kind: "panel", title: "Import your recovery key to view your profile", text: "Your identity is on-chain and your encrypted profile was fetched. Only your key can decrypt it.", action: "key" }
    : shown.status === "Pending"
    ? { kind: "panel", title: "Waiting for a verifier", text: "Your identity is registered and pending. An authorised verifier must verify it before credentials can be issued.", action: null }
    : shown.status === "Verified"
    ? { kind: "quiet", title: "Your identity is verified", text: "", action: null }
    : { kind: "panel", title: "Identity " + (shown.status || "").toLowerCase(), text: "Your current on-chain status is shown in your profile below.", action: null };

  async function switchNetwork() {
    try { await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0xaa36a7" }] }); }
    catch (e) { setMsg(humanErr(e).plain); }
  }

  const stepState = (n) => { // 1 key, 2 details, 3 register — done / now / upcoming, in order
    if (n === 1) return keyReady ? "done" : "now";
    if (n === 2) return shown ? "done" : keyReady ? "now" : "";
    return shown ? "done" : busy === "register" ? "now" : "";
  };

  const createForm = (<>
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
        <div className="row"><button disabled={busy==="register"}>{busy==="register" ? "Working — follow the prompts in MetaMask…" : onChain ? "Create encrypted identity" : "Create encrypted identity (demo)"}</button></div>
      </form>
      {prog && <Progress stages={REG_STAGES} active={prog.active} done={prog.done} failed={prog.failed} txHash={prog.txHash} title="Registration progress" />}
      {prog?.failed && prog.detail && <details className="disclosure" style={{marginTop:12}}><summary style={{fontSize:14, padding:"10px 16px"}}>Show details <span className="chev">›</span></summary><div className="body"><p style={{fontFamily:"IBM Plex Mono, monospace", fontSize:12}}>{prog.detail}</p></div></details>}
      {!proxyConfigured() && onChain && <p><small>No IPFS proxy configured (VITE_IPFS_PROXY_URL) — on-chain registration will stop rather than upload plaintext or skip IPFS.</small></p>}
  </>);

  const keySection = (
    <details className="disclosure" id="key-management" open={!keyReady}>
      <summary>Encryption key &amp; recovery <span className="chev">›</span></summary>
      <div className="body">
        <p>Your identity metadata is encrypted with <b>AES-256-GCM</b> in your browser before upload. The key is held <b>only in this page's memory</b> — never in local or session storage — so you need a backup file to restore access on another device or after closing this tab.</p>
        <p><span className="key-state"><span className={"dot " + (keyReady ? "on" : "warn")}></span>{keyReady ? "Key loaded in memory" : "No key loaded"}</span></p>
        <div className="row"><button onClick={makeKey}>Generate key + download backup</button>
        <label className="filebtn">Import recovery key<input type="file" hidden onChange={loadKeyFile}/></label></div>
        <h3>Password-protected backup</h3>
        <p>Optionally, protect the backup with a password (PBKDF2-HMAC-SHA256, 250,000 iterations + AES-256-GCM). The password is used only in this moment and never stored. To import a protected backup later: type the password here first, then choose the backup file above.</p>
        <div className="row"><input type="password" style={{maxWidth:320}} placeholder="Backup password" value={backupPw} onChange={e=>setBackupPw(e.target.value)}/>
        <button onClick={downloadProtectedBackup}>Download password-protected backup</button></div>
        <p><small><b>Recovery limitation:</b> either backup restores access — the plain key file on its own, or the protected backup file plus its password. Lose both the file and (where applicable) the password, and the encrypted metadata is unrecoverable — by design. Your on-chain status and history are unaffected.</small></p>
      </div>
    </details>
  );

  return (<>
    {next.kind === "quiet"
      ? <div className="next-quiet"><StatusPill status="Verified" /> Your identity is verified. Verifiers can now issue credentials to your DID.</div>
      : <div className="next-action">
          <div className="na-text"><b>Next: {next.title}</b><span>{next.text}</span></div>
          {next.action === "key" && <a href="#key-management"><button className="primary">Import recovery key</button></a>}
          {next.action === "create" && <a href="#create-identity"><button className="primary">Create encrypted identity</button></a>}
          {next.action === "switch" && <button className="primary" onClick={switchNetwork}>Switch to Sepolia</button>}
        </div>}

    {fetchError && <div className="error-card" role="alert">
      <div className="ec-title">Couldn't load your encrypted profile.</div>
      <p>Your identity was found on-chain, but fetching the encrypted profile from IPFS failed. Your identity and status are unaffected.</p>
      <div className="row"><button className="primary" onClick={restoreFromChain}>Retry</button></div>
      <details><summary>Show details</summary><pre>{fetchError.detail}</pre></details>
    </div>}

    {!registered && <section className="section" id="create-identity">
      <h2>Create your identity</h2>
      <p className="lede">Your details are encrypted with AES-256-GCM in this browser, the ciphertext is stored on IPFS, and only its hash and your status are recorded on Ethereum.</p>
      {createForm}
    </section>}

    <section className="section">
      <h2>Your profile</h2>
      {restoreState === "loading" && !shown
        ? <div className="skeleton" aria-label="Loading profile"><div className="sk w40"></div><div className="sk w70"></div><div className="sk"></div><div className="sk w70"></div></div>
        : !shown ? <div className="empty">No identity loaded yet. Connect your wallet — an existing identity is restored automatically from the contract and IPFS.</div> : <>
        <p className="profile-name">{shown.fullName}</p>
        <dl className="kv">
          <dt>Status</dt><dd><StatusPill status={shown.status} /></dd>
          {shown.email ? <><dt>Email</dt><dd>{shown.email}</dd></> : null}
          {shown.country ? <><dt>Country</dt><dd>{shown.country}</dd></> : null}
          <dt>Your DID</dt><dd><Addr value={did} head={18} tail={10} /></dd>
          <dt>IPFS CID</dt><dd><Addr value={shown.ipfsCid} head={14} tail={10} /></dd>
          <dt>Ciphertext hash</dt><dd><Addr value={shown.metadataHash} head={14} tail={10} /></dd>
        </dl>
        <div className="row"><button onClick={()=>download(didDocument(account, chainId||1), "did-document.json")}>Download DID document</button>
        <button onClick={async()=>{ try { const r = await resolveDID(did, onChain ? await browserProvider() : null); download(r, "did-resolution.json"); } catch(e){ setMsg("DID resolution failed: " + e.message); } }}>Resolve DID (local resolver)</button></div>
      </>}
      {registered && <details className="disclosure" style={{marginTop:20}}>
        <summary style={{fontSize:14.5}}>Re-register identity <span className="chev">›</span></summary>
        <div className="body">
          <p>This wallet already has an identity. The contract does not allow a second registration for the same wallet, so submitting this form will fail on-chain — it is kept here only because re-registration was requested as an option. Your existing identity is not changed by opening this.</p>
          {createForm}
        </div>
      </details>}
    </section>

    {registered && !keyReady && keySection}

    <section className="section">
      <h2>Verification history</h2>
      {!history.length ? <div className="empty"><b>No activity yet.</b><br/>Registration, verification, and revocation events will appear here.</div> : <ul className="history">{(onChain ? history : history.slice(0, demoVisible)).map((h,i)=><li key={i}><span className="h-status"><StatusPill status={h.status} /></span><span className="h-note">{h.note}</span><span className="h-meta">{new Date(h.at).toLocaleString()} · by {String(h.by).slice(0,12)}…</span></li>)}</ul>}
      {onChain && chainHist.length < histTotal && <div className="row"><button onClick={()=>loadHistoryPage(account, chainHist.length)}>Load more history ({chainHist.length} of {histTotal})</button></div>}
      {!onChain && demoVisible < history.length && <div className="row"><button onClick={()=>setDemoVisible(v=>v+PAGE)}>Load more history ({demoVisible} of {history.length})</button></div>}
    </section>

    <section className="section">
      <h2>Check a credential</h2>
      <p className="lede">Paste a Verifiable Credential issued to you. Two different questions are answered separately: <b>is the signature valid?</b> and <b>should this credential be trusted?</b> Trust also requires the on-chain status to be Active — Unknown or Revoked credentials are not trusted, however good the signature is — and the on-chain issuer and subject must match the credential.</p>
      <textarea rows={5} placeholder='{"@context": …}' value={vcText} onChange={e=>setVcText(e.target.value)}/>
      <div className="row"><button onClick={checkVC}>Verify credential</button></div>
      {vcResult && <TrustVerdict vc={vcParsed} result={vcResult} />}
    </section>

    {!(registered && !keyReady) && keySection}
  </>);
}
