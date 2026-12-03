import { useEffect, useState } from "react";
import UserDashboard from "./components/UserDashboard.jsx";
import VerifierDashboard from "./components/VerifierDashboard.jsx";
import { hasContract, CONTRACT_ADDRESS, currentChainId } from "./lib/contract";
import { proxyConfigured } from "./lib/ipfs";
import { addrUrl, shortMiddle } from "./components/ui.jsx";

const LS = "did-demo-state-v2";
const EXPECTED_CHAIN = 11155111; // Sepolia
const REPO = "https://github.com/king-of-codeing/decentralized-identity-verification";
export default function App() {
  const [account, setAccount] = useState("");
  const [chainId, setChainId] = useState(1);
  const [tab, setTab] = useState("user");
  const [msg, setMsg] = useState("");
  const saved = (()=>{ try { return JSON.parse(localStorage.getItem(LS))||{}; } catch { return {}; } })();
  const [profile, setProfile] = useState(saved.profile || null);
  const [history, setHistory] = useState(saved.history || []);
  useEffect(()=>{ if (!hasContract()) localStorage.setItem(LS, JSON.stringify({ profile, history })); },[profile, history]);

  async function connect() {
    if (!window.ethereum) return setMsg("MetaMask not found. Install MetaMask — there is no fake wallet in this version.");
    const [a] = await window.ethereum.request({ method:"eth_requestAccounts" }); setAccount(a); try { setChainId(await currentChainId()); } catch {} setMsg("Wallet connected: " + a);
  }
  useEffect(()=>{ if (window.ethereum?.on) { const f = (a)=>setAccount(a[0]||""); window.ethereum.on("accountsChanged", f); return ()=>window.ethereum.removeListener?.("accountsChanged", f); } },[]);

  const wrongNetwork = Boolean(account && hasContract() && chainId && chainId !== EXPECTED_CHAIN);

  return (<div className="wrap">
    <header className="topbar">
      <div className="wordmark">Decentralized Identity <span>Verification</span></div>
      {account
        ? <button className="wallet-btn" onClick={connect}>{shortMiddle(account, 6, 4)}</button>
        : <button className="wallet-btn primary" onClick={connect}>Connect MetaMask</button>}
    </header>

    {!account ? (
      <div className="intro">
        <h1>Create, encrypt, store, and verify digital identities.</h1>
        <p>Your identity is encrypted in this browser, stored on IPFS, and anchored to Ethereum. Only a hash and the verification status go on-chain — documents never do.</p>
      </div>
    ) : (
      <div className="compact-head"><div className="ch-line">Your identity</div></div>
    )}

    <div className="statusbar" aria-label="System status">
      <div className="stat"><span className={"dot " + (account ? "on" : "off")}></span><b>Wallet</b><span className="val">{account ? shortMiddle(account, 6, 4) : "not connected"}</span></div>
      <div className="stat"><span className={"dot " + (!account ? "off" : wrongNetwork ? "warn" : "on")}></span><b>Network</b><span className="val">{account ? (chainId === EXPECTED_CHAIN ? "Sepolia" : "chain " + chainId) : "—"}</span></div>
      <div className="stat"><span className={"dot " + (hasContract() ? "on" : "warn")}></span><b>Contract</b><span className="val">{hasContract() ? <a href={addrUrl(CONTRACT_ADDRESS)} target="_blank" rel="noreferrer">{shortMiddle(CONTRACT_ADDRESS, 6, 4)}</a> : "not configured (demo)"}</span></div>
      <div className="stat"><span className={"dot " + (proxyConfigured() ? "on" : "warn")}></span><b>IPFS proxy</b><span className="val">{proxyConfigured() ? "connected" : "not configured"}</span></div>
    </div>

    {!hasContract() && <div className="notice"><b>Demo mode.</b> No contract address is configured (<code>VITE_CONTRACT_ADDRESS</code> is empty), so registrations stay local and no blockchain transaction is sent. Verifier actions are disabled in demo mode — they are real transactions. Deploy the contract to go on-chain.</div>}
    {wrongNetwork && <div className="warnbar"><b>Wrong network.</b> Your wallet is on chain {chainId}, but this app is configured for Sepolia ({EXPECTED_CHAIN}). Switch networks in MetaMask before transacting — transactions on the wrong network will fail or be meaningless.</div>}
    <nav className="tabs"><button className={tab==="user"?"active":""} onClick={()=>setTab("user")}>Your identity</button>
    <button className={tab==="verifier"?"active":""} onClick={()=>setTab("verifier")}>Verifier</button></nav>
    {msg && <div className="msg" role="status">{msg}</div>}
    <main>{tab==="user"
      ? <UserDashboard account={account} chainId={chainId} profile={profile} setProfile={setProfile} history={history} setHistory={setHistory} setMsg={setMsg}/>
      : <VerifierDashboard account={account} chainId={chainId} setMsg={setMsg}/>}</main>
    <footer>
      <a href={hasContract() ? addrUrl(CONTRACT_ADDRESS) : REPO} target="_blank" rel="noreferrer">Contract on Sepolia Etherscan</a>
      <span className="sep">·</span>
      <a href={REPO} target="_blank" rel="noreferrer">GitHub repository</a>
      <span className="sep">·</span>
      Sepolia testnet only · No mainnet deployment
    </footer>
  </div>);
}
