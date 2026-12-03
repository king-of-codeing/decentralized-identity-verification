// did:ethr (ERC-1056 style identifiers).
// Format: mainnet (chain 1) -> did:ethr:0x<address>
//         other networks    -> did:ethr:0x<chainIdHex>:0x<address>   e.g. Sepolia did:ethr:0xaa36a7:0x<address>
// RESOLUTION: resolveDID() below is a LOCAL resolver - it builds the DID Document from the
// identifier and, when a provider is supplied, confirms the account exists on the claimed
// network. It is NOT the Universal Resolver and does not fetch registry state from an
// ERC-1056 registry contract; that limitation is explicit.
export function didForAddress(addr, chainId = 1) {
  const a = addr.toLowerCase();
  return Number(chainId) === 1 ? `did:ethr:${a}` : `did:ethr:0x${Number(chainId).toString(16)}:${a}`;
}
export function parseDID(did) {
  let m = /^did:ethr:(0x[0-9a-fA-F]{40})$/.exec(did || "");
  if (m) return { chainId: 1, address: m[1].toLowerCase() };
  m = /^did:ethr:0x([0-9a-fA-F]+):(0x[0-9a-fA-F]{40})$/.exec(did || "");
  if (m) return { chainId: parseInt(m[1], 16), address: m[2].toLowerCase() };
  m = /^did:ethr:([a-z]+):(0x[0-9a-fA-F]{40})$/.exec(did || ""); // named-network form, e.g. sepolia
  if (m) { const named = { sepolia: 11155111, mainnet: 1, goerli: 5 }; if (named[m[1]]) return { chainId: named[m[1]], address: m[2].toLowerCase() }; }
  return null;
}
export function didDocument(addr, chainId = 1) {
  const did = didForAddress(addr, chainId); const a = addr; // keep checksum case in blockchainAccountId
  return { "@context": ["https://www.w3.org/ns/did/v1", "https://w3id.org/security/suites/secp256k1recovery-2020/v2"], id: did,
    verificationMethod: [{ id: `${did}#controller`, type: "EcdsaSecp256k1RecoveryMethod2020", controller: did, blockchainAccountId: `eip155:${chainId}:${a}` }],
    authentication: [`${did}#controller`], assertionMethod: [`${did}#controller`] };
}
export async function resolveDID(did, provider = null) {
  const parsed = parseDID(did);
  if (!parsed) return { did, didDocument: null, resolutionMetadata: { error: "invalidDid" } };
  let accountChecked = null;
  if (provider) {
    const net = await provider.getNetwork();
    if (Number(net.chainId) !== parsed.chainId) return { did, didDocument: null, resolutionMetadata: { error: "networkMismatch", detail: `DID is for chain ${parsed.chainId}, provider is on ${net.chainId}` } };
    const [balance, txCount] = await Promise.all([provider.getBalance(parsed.address), provider.getTransactionCount(parsed.address)]);
    accountChecked = { balanceWei: balance.toString(), transactionCount: txCount };
  }
  return { did, didDocument: didDocument(parsed.address, parsed.chainId), didDocumentMetadata: {}, resolutionMetadata: { contentType: "application/did+ld+json", resolver: "local (not Universal Resolver)", accountChecked } };
}
