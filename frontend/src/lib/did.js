// did:ethr - the DID is derived from the Ethereum address, resolvable without a central registry.
export function didForAddress(addr) { return `did:ethr:${addr.toLowerCase()}`; }
export function addressFromDid(did) { const m = /^did:ethr:(0x[0-9a-fA-F]{40})$/.exec(did || ""); return m ? m[1] : null; }
export function didDocument(addr) {
  const did = didForAddress(addr);
  return { "@context": ["https://www.w3.org/ns/did/v1"], id: did,
    verificationMethod: [{ id: `${did}#controller`, type: "EcdsaSecp256k1RecoveryMethod2020", controller: did, blockchainAccountId: `eip155:1:${addr}` }],
    authentication: [`${did}#controller`] };
}
