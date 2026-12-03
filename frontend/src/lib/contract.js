import { ethers } from "ethers";
export const CONTRACT_ADDRESS = import.meta.env.VITE_CONTRACT_ADDRESS || "";
export const EXPECTED_CHAIN_ID = import.meta.env.VITE_CHAIN_ID ? Number(import.meta.env.VITE_CHAIN_ID) : null;
export const ABI = [
  "function registerIdentity(string ipfsCid, bytes32 metadataHash)",
  "function updateIdentity(string ipfsCid, bytes32 metadataHash)",
  "function verifyIdentity(address user, string note)",
  "function revokeIdentity(address user, string reason)",
  "function issueCredential(address subject, bytes32 vcHash)",
  "function revokeCredential(bytes32 vcHash)",
  "function getCredential(bytes32 vcHash) view returns (tuple(address issuer,address subject,uint8 status,uint256 issuedAt))",
  "function credentialStatus(bytes32 vcHash) view returns (uint8)",
  "function isCredentialAnchored(bytes32 vcHash) view returns (bool)",
  "function getIdentity(address user) view returns (tuple(address wallet,string ipfsCid,bytes32 metadataHash,uint8 status,uint256 createdAt,uint256 updatedAt,bool exists))",
  "function getHistory(address user) view returns (tuple(address subject,address verifier,uint8 status,string note,uint256 timestamp)[])",
  "function getHistoryPaginated(address user, uint256 offset, uint256 limit) view returns (tuple(address subject,address verifier,uint8 status,string note,uint256 timestamp)[] out, uint256 total)",
  "function isVerified(address user) view returns (bool)",
  "function verifiers(address a) view returns (bool)",
  "function owner() view returns (address)",
  "function didOf(address user) view returns (string)"
];
export const STATUS = ["None","Pending","Verified","Revoked"];
export const CRED_STATUS = ["Unknown","Active","Revoked"];
export function hasContract() { return Boolean(CONTRACT_ADDRESS); }
export async function browserProvider() {
  if (!window.ethereum) throw new Error("MetaMask not found. Install MetaMask to use on-chain mode.");
  const p = new ethers.BrowserProvider(window.ethereum);
  if (EXPECTED_CHAIN_ID) { const n = await p.getNetwork(); if (Number(n.chainId) !== EXPECTED_CHAIN_ID) throw new Error(`Wrong network: connected chain ${n.chainId}, expected ${EXPECTED_CHAIN_ID}. Switch in MetaMask.`); }
  return p;
}
export async function currentChainId() { const p = await browserProvider(); return Number((await p.getNetwork()).chainId); }
export async function walletSigner() { const p = await browserProvider(); return p.getSigner(); }
export async function writeContract() { const p = await browserProvider(); return new ethers.Contract(CONTRACT_ADDRESS, ABI, await p.getSigner()); }
export async function readContract() { const p = await browserProvider(); return new ethers.Contract(CONTRACT_ADDRESS, ABI, p); }
