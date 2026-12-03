import { useEffect, useState } from "react";
import UserDashboard from "./components/UserDashboard.jsx";
import VerifierDashboard from "./components/VerifierDashboard.jsx";
import { hasContract, CONTRACT_ADDRESS, currentChainId } from "./lib/contract";

const LS = "did-demo-state-v2";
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

  return (<div className="wrap">
    <header><div><h1>🪪 Decentralized Identity Verification</h1><p>Ethereum + IPFS — only hashes on-chain, documents never stored raw.</p></div>
    <button onClick={connect}>{account ? account.slice(0,6)+"…"+account.slice(-4) : "Connect MetaMask"}</button></header>
    {!hasContract()
      ? <div className="banner"><b>Demo mode:</b> no contract address configured (<code>VITE_CONTRACT_ADDRESS</code> is empty), so registrations are local-only and no blockchain transaction is sent. Verifier actions are disabled in demo mode — they are real transactions. Deploy the contract to go on-chain.</div>
      : <div className="banner ok">On-chain mode: contract {CONTRACT_ADDRESS.slice(0,8)}… — actions send real transactions via MetaMask.</div>}
    <nav className="tabs"><button className={tab==="user"?"active":""} onClick={()=>setTab("user")}>User Dashboard</button>
    <button className={tab==="verifier"?"active":""} onClick={()=>setTab("verifier")}>Verifier Dashboard</button></nav>
    {msg && <div className="msg">{msg}</div>}
    <main>{tab==="user"
      ? <UserDashboard account={account} chainId={chainId} profile={profile} setProfile={setProfile} history={history} setHistory={setHistory} setMsg={setMsg}/>
      : <VerifierDashboard account={account} chainId={chainId} setMsg={setMsg}/>}</main>
    <footer>Solidity + React + MetaMask + Ethereum + IPFS · Sepolia testnet only · No mainnet deployment</footer>
  </div>);
}
