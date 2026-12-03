import { ethers } from "ethers";
export const CONTRACT_ADDRESS = import.meta.env.VITE_CONTRACT_ADDRESS || "";
export const EXPECTED_CHAIN_ID = import.meta.env.VITE_CHAIN_ID ? Number(import.meta.env.VITE_CHAIN_ID) : null; // e.g. 11155111 Sepolia, 31337 Hardhat
export const ABI = [
  "function registerIdentity(string ipfsCid, bytes32 metadataHash)",
  "function updateIdentity(string ipfsCid, bytes32 metadataHash)",
  "function verifyIdentity(address user, string note)",
  "function revokeIdentity(address user, string reason)",
  "function anchorCredential(bytes32 vcHash)",
  "function isCredentialAnchored(bytes32 vcHash) view returns (bool)",
  "function getIdentity(address user) view returns (tuple(address wallet,string ipfsCid,bytes32 metadataHash,uint8 status,uint256 createdAt,uint256 updatedAt,bool exists))",
  "function getHistory(address user) view returns (tuple(address subject,address verifier,uint8 status,string note,uint256 timestamp)[])",
  "function isVerified(address user) view returns (bool)",
  "function verifiers(address a) view returns (bool)",
  "function owner() view returns (address)",
  "function didOf(address user) pure returns (string)"
];
export const STATUS = ["None","Pending","Verified","Revoked"];
export function hasContract() { return Boolean(CONTRACT_ADDRESS); }
export async function browserProvider() {
  if (!window.ethereum) throw new Error("MetaMask not found. Install MetaMask to use on-chain mode.");
  const p = new ethers.BrowserProvider(window.ethereum);
  if (EXPECTED_CHAIN_ID) { const n = await p.getNetwork(); if (Number(n.chainId) !== EXPECTED_CHAIN_ID) throw new Error(`Wrong network: connected chain ${n.chainId}, expected ${EXPECTED_CHAIN_ID}. Switch in MetaMask.`); }
  return p;
}
export async function writeContract() { const p = await browserProvider(); return new ethers.Contract(CONTRACT_ADDRESS, ABI, await p.getSigner()); }
export async function readContract() { const p = await browserProvider(); return new ethers.Contract(CONTRACT_ADDRESS, ABI, p); }
export async function sendTx(fn) { const tx = await fn(); return tx.wait(); }
