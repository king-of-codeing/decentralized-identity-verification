// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title Decentralized Identity Verification (v3)
/// @notice State machine: None -> Pending -> Verified -> Revoked. Updates reset Verified/Pending -> Pending.
/// Only hashes + IPFS CIDs on-chain. Personal data lives encrypted on IPFS, never on-chain.
contract IdentityVerification {
    address public owner;
    enum Status { None, Pending, Verified, Revoked }
    enum CredentialStatus { Unknown, Active, Revoked }

    struct Identity { address wallet; string ipfsCid; bytes32 metadataHash; Status status; uint256 createdAt; uint256 updatedAt; bool exists; }
    struct VerificationRecord { address subject; address verifier; Status status; string note; uint256 timestamp; }
    struct Credential { address issuer; address subject; CredentialStatus status; uint256 issuedAt; }

    mapping(address => Identity) private identities;
    mapping(address => bool) public verifiers;
    mapping(address => VerificationRecord[]) private history;
    mapping(bytes32 => address) public credentialAnchors;
    mapping(bytes32 => Credential) public credentials;
    address[] public registeredUsers;

    event IdentityRegistered(address indexed user, string ipfsCid, uint256 timestamp);
    event IdentityUpdated(address indexed user, string ipfsCid, uint256 timestamp);
    event IdentityVerified(address indexed user, address indexed verifier, uint256 timestamp);
    event IdentityRevoked(address indexed user, address indexed verifier, string reason, uint256 timestamp);
    event VerifierAdded(address indexed verifier);
    event VerifierRemoved(address indexed verifier);
    event CredentialAnchored(address indexed user, bytes32 vcHash, uint256 timestamp);
    event CredentialIssued(address indexed issuer, address indexed subject, bytes32 vcHash, uint256 timestamp);
    event CredentialRevoked(bytes32 indexed vcHash, address indexed by, uint256 timestamp);
    event OwnershipTransferred(address indexed oldOwner, address indexed newOwner);

    modifier onlyOwner() { require(msg.sender == owner, "Only owner"); _; }
    modifier onlyVerifier() { require(verifiers[msg.sender] || msg.sender == owner, "Not a verifier"); _; }

    constructor() { owner = msg.sender; verifiers[msg.sender] = true; }

    function transferOwnership(address n) external onlyOwner { require(n != address(0), "Zero address"); emit OwnershipTransferred(owner, n); owner = n; }
    function addVerifier(address v) external onlyOwner { require(v != address(0), "Zero address"); verifiers[v] = true; emit VerifierAdded(v); }
    function removeVerifier(address v) external onlyOwner { require(v != address(0), "Zero address"); verifiers[v] = false; emit VerifierRemoved(v); }

    /// @dev Basic CID sanity: plausible length, no whitespace/control characters. Full CID parsing belongs off-chain.
    function _validateCid(string calldata cid) internal pure {
        bytes memory b = bytes(cid);
        require(b.length >= 10 && b.length <= 128, "Invalid IPFS CID length");
        for (uint i = 0; i < b.length; i++) require(b[i] > 0x20 && b[i] < 0x7f, "Invalid IPFS CID characters");
    }

    function registerIdentity(string calldata ipfsCid, bytes32 metadataHash) external {
        _validateCid(ipfsCid);
        Identity storage idn = identities[msg.sender];
        require(!(idn.exists && idn.status == Status.Verified), "Already verified; use updateIdentity");
        if (!idn.exists) registeredUsers.push(msg.sender);
        identities[msg.sender] = Identity(msg.sender, ipfsCid, metadataHash, Status.Pending, idn.exists ? idn.createdAt : block.timestamp, block.timestamp, true);
        history[msg.sender].push(VerificationRecord(msg.sender, msg.sender, Status.Pending, "Identity registered", block.timestamp));
        emit IdentityRegistered(msg.sender, ipfsCid, block.timestamp);
    }

    function updateIdentity(string calldata ipfsCid, bytes32 metadataHash) external {
        _validateCid(ipfsCid);
        require(identities[msg.sender].exists, "No identity");
        identities[msg.sender].ipfsCid = ipfsCid;
        identities[msg.sender].metadataHash = metadataHash;
        identities[msg.sender].status = Status.Pending; // any update always requires re-verification
        identities[msg.sender].updatedAt = block.timestamp;
        history[msg.sender].push(VerificationRecord(msg.sender, msg.sender, Status.Pending, "Identity updated", block.timestamp));
        emit IdentityUpdated(msg.sender, ipfsCid, block.timestamp);
    }

    function verifyIdentity(address user, string calldata note) external onlyVerifier {
        require(identities[user].exists, "No identity");
        require(identities[user].status == Status.Pending, "Identity not pending");
        identities[user].status = Status.Verified; identities[user].updatedAt = block.timestamp;
        history[user].push(VerificationRecord(user, msg.sender, Status.Verified, note, block.timestamp));
        emit IdentityVerified(user, msg.sender, block.timestamp);
    }

    function revokeIdentity(address user, string calldata reason) external onlyVerifier {
        require(identities[user].exists, "No identity");
        require(identities[user].status == Status.Verified, "Identity not verified");
        identities[user].status = Status.Revoked; identities[user].updatedAt = block.timestamp;
        history[user].push(VerificationRecord(user, msg.sender, Status.Revoked, reason, block.timestamp));
        emit IdentityRevoked(user, msg.sender, reason, block.timestamp);
    }

    /// @notice Issue a credential: only an authorised verifier, only for a currently Verified subject.
    function issueCredential(address subject, bytes32 vcHash) external onlyVerifier {
        require(identities[subject].exists, "No identity");
        require(identities[subject].status == Status.Verified, "Subject not verified");
        require(credentials[vcHash].status == CredentialStatus.Unknown, "Credential already exists");
        credentials[vcHash] = Credential(msg.sender, subject, CredentialStatus.Active, block.timestamp);
        credentialAnchors[vcHash] = subject;
        emit CredentialIssued(msg.sender, subject, vcHash, block.timestamp);
        emit CredentialAnchored(subject, vcHash, block.timestamp);
    }

    function revokeCredential(bytes32 vcHash) external {
        Credential storage c = credentials[vcHash];
        require(c.status == CredentialStatus.Active, "Credential not active");
        require(msg.sender == c.issuer || msg.sender == owner || verifiers[msg.sender], "Not authorised to revoke");
        c.status = CredentialStatus.Revoked;
        emit CredentialRevoked(vcHash, msg.sender, block.timestamp);
    }

    function getCredential(bytes32 vcHash) external view returns (Credential memory) { return credentials[vcHash]; }
    function credentialStatus(bytes32 vcHash) external view returns (CredentialStatus) { return credentials[vcHash].status; }
    function isCredentialAnchored(bytes32 vcHash) external view returns (bool) { return credentialAnchors[vcHash] != address(0); }

    function getIdentity(address user) external view returns (Identity memory) { return identities[user]; }
    function getHistory(address user) external view returns (VerificationRecord[] memory) { return history[user]; }
    function getHistoryLength(address user) external view returns (uint256) { return history[user].length; }
    /// @notice Paginated history, newest-first order is left to the client; this returns the [offset, offset+limit) slice.
    function getHistoryPaginated(address user, uint256 offset, uint256 limit) external view returns (VerificationRecord[] memory out, uint256 total) {
        total = history[user].length;
        if (offset >= total) return (new VerificationRecord[](0), total);
        uint256 end = offset + limit; if (end > total) end = total;
        out = new VerificationRecord[](end - offset);
        for (uint256 i = offset; i < end; i++) out[i - offset] = history[user][i];
    }
    function isVerified(address user) external view returns (bool) { return identities[user].status == Status.Verified; }
    function totalUsers() external view returns (uint256) { return registeredUsers.length; }
    function getRegisteredUsers(uint256 offset, uint256 limit) external view returns (address[] memory out) {
        uint256 n = registeredUsers.length; if (offset >= n) return new address[](0);
        uint256 end = offset + limit; if (end > n) end = n;
        out = new address[](end - offset);
        for (uint256 i = offset; i < end; i++) out[i - offset] = registeredUsers[i];
    }
    /// @notice did:ethr for THIS chain: did:ethr:<address> on mainnet, did:ethr:0x<chainIdHex>:<address> elsewhere (e.g. Sepolia 0xaa36a7).
    function didOf(address user) external view returns (string memory) {
        if (block.chainid == 1) return string(abi.encodePacked("did:ethr:", toHex(user)));
        return string(abi.encodePacked("did:ethr:", toHexUint(block.chainid), ":", toHex(user)));
    }
    function toHex(address a) internal pure returns (string memory) {
        bytes memory b = abi.encodePacked(a); bytes memory hc = "0123456789abcdef"; bytes memory s = new bytes(42);
        s[0] = "0"; s[1] = "x";
        for (uint i = 0; i < 20; i++) { s[2+i*2] = hc[uint8(b[i]) >> 4]; s[3+i*2] = hc[uint8(b[i]) & 0x0f]; }
        return string(s);
    }
    function toHexUint(uint256 v) internal pure returns (string memory) {
        if (v == 0) return "0x0";
        bytes memory hc = "0123456789abcdef"; uint256 n = v; uint256 len = 0; while (n > 0) { len++; n >>= 4; }
        bytes memory s = new bytes(len + 2); s[0] = "0"; s[1] = "x";
        for (uint256 i = len; i > 0; i--) { s[1 + i] = hc[v & 0xf]; v >>= 4; }
        return string(s);
    }
}
