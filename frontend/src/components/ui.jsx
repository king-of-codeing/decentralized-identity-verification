import { useState } from "react";

// Shared presentation helpers. No blockchain/crypto logic lives here — display only.

export const ETHERSCAN = "https://sepolia.etherscan.io";
export const txUrl = (hash) => `${ETHERSCAN}/tx/${hash}`;
export const addrUrl = (addr) => `${ETHERSCAN}/address/${addr}`;

export function shortMiddle(s, head = 6, tail = 5) {
  s = String(s || "");
  return s.length <= head + tail + 1 ? s : s.slice(0, head) + "…" + s.slice(-tail);
}

export function CopyBtn({ value, label = "Copy" }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try { await navigator.clipboard.writeText(String(value)); } catch {
      const ta = document.createElement("textarea"); ta.value = String(value); document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove();
    }
    setCopied(true); setTimeout(() => setCopied(false), 1200);
  }
  return (<button type="button" className="copybtn" onClick={copy} aria-label={label} title={copied ? "Copied" : label}>
    {copied
      ? <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>
      : <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>}
    <span className="sr-only">{copied ? "Copied" : label}</span>
  </button>);
}

// Long identifier (DID, CID, hash, address): middle-truncated, never wraps mid-string,
// copy button attached, tap/click the value to expand the full string.
export function Addr({ value, head = 10, tail = 8, copy = true }) {
  const [open, setOpen] = useState(false);
  if (!value) return <span>—</span>;
  const full = String(value);
  const needsTrunc = full.length > head + tail + 1;
  return (<span className="addr">
    <button type="button" className="addr-val" onClick={() => needsTrunc && setOpen(o => !o)} title={needsTrunc ? (open ? "Tap to shorten" : "Tap to show the full value") : full} aria-expanded={needsTrunc ? open : undefined}>
      {open || !needsTrunc ? full : shortMiddle(full, head, tail)}
    </button>
    {copy && <CopyBtn value={full} label={"Copy " + full.slice(0, 20) + "…"} />}
  </span>);
}

// One status pill everywhere: dot + label, same colors for the same status.
export function StatusPill({ status, large = false }) {
  const s = String(status || "");
  return <span className={"pill " + s.toLowerCase() + (large ? " large" : "")}><span className="dot"></span>{s}</span>;
}

// The single collapsible-section style used across the app.
export function Collapsible({ title, right = null, defaultOpen = false, children, id = undefined, small = false }) {
  const [open, setOpen] = useState(defaultOpen);
  return (<div className={"collapse" + (small ? " small" : "")} id={id}>
    <div className="collapse-head">
      <button type="button" className="collapse-toggle" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <span>{title}</span><span className={"chev" + (open ? " open" : "")} aria-hidden="true">›</span>
      </button>
      {right}
    </div>
    {open && <div className="collapse-body">{children}</div>}
  </div>);
}

// Plain-language error mapping (presentation only — the underlying error is untouched
// and available behind "Show details" wherever this is used).
export function humanErr(e) {
  const code = e?.code; const raw = String(e?.reason || e?.shortMessage || e?.message || e || "");
  if (code === 4001 || code === "ACTION_REJECTED" || /user rejected|rejected the request|user denied/i.test(raw))
    return { plain: "You rejected the request in MetaMask. Nothing was sent.", detail: raw, rejected: true };
  if (/IPFS retrieval failed|Failed to fetch|fetch failed/i.test(raw))
    return { plain: "Couldn't load the encrypted profile from IPFS.", detail: raw };
  if (/insufficient funds/i.test(raw))
    return { plain: "This wallet doesn't have enough Sepolia ETH for the transaction fee.", detail: raw };
  return { plain: raw.length > 180 ? raw.slice(0, 180) + "…" : raw, detail: raw };
}

// Transaction progress: named stages that reflect real state only. A stage is marked
// done only by the caller after the underlying promise has resolved.
export function Progress({ stages, active, done = [], failed = null, txHash = null, title = "Progress" }) {
  if (!stages || (!active && !done.length && !failed)) return null;
  const stateOf = (k) => failed === k ? "failed" : done.includes(k) ? "done" : active === k ? "active" : "todo";
  return (<div className="progress" role="status" aria-label={title}>
    <ol>
      {stages.map(st => { const s = stateOf(st.key); return (
        <li key={st.key} className={"stage " + s}>
          <span className="glyph" aria-hidden="true">{s === "done" ? "✓" : s === "failed" ? "✕" : s === "active" ? "◌" : "–"}</span>
          <span className="s-label">{st.label}</span>
          <span className="sr-only">{s === "done" ? "(completed)" : s === "failed" ? "(failed)" : s === "active" ? "(in progress)" : "(not started)"}</span>
        </li> ); })}
    </ol>
    {txHash && <div className="progress-tx">Transaction <Addr value={txHash} head={10} tail={8} /> <a href={txUrl(txHash)} target="_blank" rel="noreferrer">View on Etherscan</a></div>}
  </div>);
}
