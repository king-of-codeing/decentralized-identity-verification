import { useEffect, useRef, useState } from "react";
import UserDashboard from "./components/UserDashboard.jsx";
import VerifierDashboard from "./components/VerifierDashboard.jsx";
import { hasContract, CONTRACT_ADDRESS, currentChainId } from "./lib/contract";
import { proxyConfigured } from "./lib/ipfs";
import { addrUrl, shortMiddle } from "./components/ui.jsx";

const LS = "did-demo-state-v2";
const EXPECTED_CHAIN = 11155111; // Sepolia
const REPO = "https://github.com/king-of-codeing/decentralized-identity-verification";
// Messages that must stay until the user acts on them; everything else is a
// transient notice and auto-dismisses.
const PERSISTENT = /^(Error|Restore failed|MetaMask not found|No identity registered|Enter a valid|Subject must|Verifier actions|Connect your wallet first|Generate \(or import\)|Key\/decryption failed|Protected backup failed|DID resolution failed)/;
export default function App() {
  const [account, setAccount] = useState("");
  const [chainId, setChainId] = useState(1);
  const [tab, setTab] = useState("user");
  const [msg, setMsg] = useState("");
  const [popOpen, setPopOpen] = useState(false);
  const popRef = useRef(null);
  const popBtnRef = useRef(null);
  const saved = (()=>{ try { return JSON.parse(localStorage.getItem(LS))||{}; } catch { return {}; } })();
  const [profile, setProfile] = useState(saved.profile || null);
  const [history, setHistory] = useState(saved.history || []);
  useEffect(()=>{ if (!hasContract()) localStorage.setItem(LS, JSON.stringify({ profile, history })); },[profile, history]);
  useEffect(()=>{
    if (!msg || PERSISTENT.test(msg)) return;
    const t = setTimeout(()=>setMsg(m => (m === msg ? "" : m)), 7000);
    return ()=>clearTimeout(t);
  },[msg]);
  useEffect(()=>{
    if (!popOpen) return;
    const onKey = (e) => { if (e.key === "Escape") { setPopOpen(false); popBtnRef.current?.focus(); } };
    const onDown = (e) => { if (popRef.current && !popRef.current.contains(e.target)) setPopOpen(false); };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return ()=>{ document.removeEventListener("keydown", onKey); document.removeEventListener("mousedown", onDown); };
  },[popOpen]);

  async function connect() {
    if (!window.ethereum) return setMsg("MetaMask not found. Install MetaMask — there is no fake wallet in this version.");
    const [a] = await window.ethereum.request({ method:"eth_requestAccounts" }); setAccount(a); try { setChainId(await currentChainId()); } catch {} setMsg("Wallet connected: " + a);
  }
  useEffect(()=>{ if (window.ethereum?.on) { const f = (a)=>setAccount(a[0]||""); window.ethereum.on("accountsChanged", f); return ()=>window.ethereum.removeListener?.("accountsChanged", f); } },[]);

  const wrongNetwork = Boolean(account && hasContract() && chainId && chainId !== EXPECTED_CHAIN);

  return (<div className={"wrap" + (msg && !PERSISTENT.test(msg) ? " has-toast" : "")}>
    <header className="topbar">
      <div className="wordmark">Decentralized Identity <span>Verification</span></div>
      {account && <div className="head-status" ref={popRef}>
        <button className="head-pill" ref={popBtnRef} onClick={()=>setPopOpen(o=>!o)} aria-expanded={popOpen} aria-haspopup="true" title="Connection details">
          <span className={"dot " + (wrongNetwork ? "warn" : "on")}></span>{wrongNetwork ? "Wrong network" : "Sepolia · Connected"} · {shortMiddle(account, 6, 4)}
        </button>
        {popOpen && <div className="head-pop">
          <div className="stat"><span className="dot on"></span><b>Wallet</b><span className="val">{shortMiddle(account, 6, 4)}</span></div>
          <div className="stat"><span className={"dot " + (wrongNetwork ? "warn" : "on")}></span><b>Network</b><span className="val">{chainId === EXPECTED_CHAIN ? "Sepolia" : "chain " + chainId}</span></div>
          <div className="stat"><span className={"dot " + (hasContract() ? "on" : "warn")}></span><b>Contract</b><span className="val">{hasContract() ? <a href={addrUrl(CONTRACT_ADDRESS)} target="_blank" rel="noreferrer">{shortMiddle(CONTRACT_ADDRESS, 6, 4)}</a> : "not configured (demo)"}</span></div>
          <div className="stat"><span className={"dot " + (proxyConfigured() ? "on" : "warn")}></span><b>IPFS proxy</b><span className="val">{proxyConfigured() ? "connected" : "not configured"}</span></div>
        </div>}
      </div>}
    </header>

    {account && (wrongNetwork || !proxyConfigured() || !hasContract()) && <div className="statusbar" aria-label="System status">
      <div className="stat"><span className="dot on"></span><b>Wallet</b><span className="val">{shortMiddle(account, 6, 4)}</span></div>
      <div className="stat"><span className={"dot " + (wrongNetwork ? "warn" : "on")}></span><b>Network</b><span className="val">{chainId === EXPECTED_CHAIN ? "Sepolia" : "chain " + chainId}</span></div>
      <div className="stat"><span className={"dot " + (hasContract() ? "on" : "warn")}></span><b>Contract</b><span className="val">{hasContract() ? <a href={addrUrl(CONTRACT_ADDRESS)} target="_blank" rel="noreferrer">{shortMiddle(CONTRACT_ADDRESS, 6, 4)}</a> : "not configured (demo)"}</span></div>
      <div className="stat"><span className={"dot " + (proxyConfigured() ? "on" : "warn")}></span><b>IPFS proxy</b><span className="val">{proxyConfigured() ? "connected" : "not configured"}</span></div>
    </div>}

    {!hasContract() && <div className="notice"><b>Demo mode.</b> No contract address is configured (<code>VITE_CONTRACT_ADDRESS</code> is empty), so registrations stay local and no blockchain transaction is sent. Verifier actions are disabled in demo mode — they are real transactions. Deploy the contract to go on-chain.</div>}
    {wrongNetwork && <div className="warnbar"><b>Wrong network.</b> Your wallet is on chain {chainId}, but this app is configured for Sepolia ({EXPECTED_CHAIN}). Switch networks in MetaMask before transacting — transactions on the wrong network will fail or be meaningless.</div>}
    {msg && PERSISTENT.test(msg) && <div className="msg" role="status">{msg}</div>}
    {msg && !PERSISTENT.test(msg) && <div className="toastbar" role="status"><div className="toast-in">{msg}</div></div>}

    {!account ? (
      <div className="intro">
        <h1>Create, encrypt, store, and verify digital identities.</h1>
        <p>Encrypted in your browser, stored on IPFS, anchored to Ethereum.</p>
        <div className="landing-steps">
          <div className="lstep"><span className="n">1</span><div><b>Connect your wallet</b><span>Your wallet is your identity — no account or password.</span></div></div>
          <div className="lstep"><span className="n">2</span><div><b>Create your encrypted identity</b><span>Your details are encrypted in this browser; only the ciphertext goes to IPFS.</span></div></div>
          <div className="lstep"><span className="n">3</span><div><b>Get verified</b><span>An authorised verifier records your status on Ethereum, and can issue credentials to you.</span></div></div>
        </div>
        <button className="primary" onClick={connect}>Connect MetaMask</button>
      </div>
    ) : (<>
      <nav className="tabs"><button className={tab==="user"?"active":""} onClick={()=>setTab("user")}>Your identity</button>
      <button className={tab==="verifier"?"active":""} onClick={()=>setTab("verifier")}>Verifier</button></nav>
      <main>{tab==="user"
        ? <UserDashboard account={account} chainId={chainId} profile={profile} setProfile={setProfile} history={history} setHistory={setHistory} setMsg={setMsg}/>
        : <VerifierDashboard account={account} chainId={chainId} setMsg={setMsg}/>}</main>
    </>)}
    <footer>
      <a href={hasContract() ? addrUrl(CONTRACT_ADDRESS) : REPO} target="_blank" rel="noreferrer">Contract on Sepolia Etherscan</a>
      <span className="sep">·</span>
      <a href={REPO} target="_blank" rel="noreferrer">GitHub repository</a>
      <span className="sep">·</span>
      Sepolia testnet only · No mainnet deployment
    </footer>
  </div>);
}
