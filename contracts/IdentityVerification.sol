// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title Decentralized Identity Verification (v2)
/// @notice Only hashes + IPFS CIDs are stored on-chain. Raw personal data/documents never go on-chain.
contract IdentityVerification {
    address public owner;
    enum Status { None, Pending, Verified, Revoked }

    struct Identity { address wallet; string ipfsCid; bytes32 metadataHash; Status status; uint256 createdAt; uint256 updatedAt; bool exists; }
    struct VerificationRecord { address subject; address verifier; Status status; string note; uint256 timestamp; }

    mapping(address => Identity) private identities;
    mapping(address => bool) public verifiers;
    mapping(address => VerificationRecord[]) private history;
    mapping(bytes32 => address) public credentialAnchors; // vcHash => issuer/subject wallet
    address[] public registeredUsers;

    event IdentityRegistered(address indexed user, string ipfsCid, uint256 timestamp);
    event IdentityUpdated(address indexed user, string ipfsCid, uint256 timestamp);
    event IdentityVerified(address indexed user, address indexed verifier, uint256 timestamp);
    event IdentityRevoked(address indexed user, address indexed verifier, string reason, uint256 timestamp);
    event VerifierAdded(address indexed verifier);
    event VerifierRemoved(address indexed verifier);
    event CredentialAnchored(address indexed user, bytes32 vcHash, uint256 timestamp);
    event OwnershipTransferred(address indexed oldOwner, address indexed newOwner);

    modifier onlyOwner() { require(msg.sender == owner, "Only owner"); _; }
    modifier onlyVerifier() { require(verifiers[msg.sender] || msg.sender == owner, "Not a verifier"); _; }

    constructor() { owner = msg.sender; verifiers[msg.sender] = true; }

    function transferOwnership(address n) external onlyOwner { require(n != address(0), "Zero address"); emit OwnershipTransferred(owner, n); owner = n; }
    function addVerifier(address v) external onlyOwner { verifiers[v] = true; emit VerifierAdded(v); }
    function removeVerifier(address v) external onlyOwner { verifiers[v] = false; emit VerifierRemoved(v); }

    function registerIdentity(string calldata ipfsCid, bytes32 metadataHash) external {
        require(bytes(ipfsCid).length > 0, "IPFS CID required");
        Identity storage idn = identities[msg.sender];
        require(!(idn.exists && idn.status == Status.Verified), "Already verified; use updateIdentity");
        if (!idn.exists) registeredUsers.push(msg.sender);
        identities[msg.sender] = Identity(msg.sender, ipfsCid, metadataHash, Status.Pending, idn.exists ? idn.createdAt : block.timestamp, block.timestamp, true);
        history[msg.sender].push(VerificationRecord(msg.sender, msg.sender, Status.Pending, "Identity registered", block.timestamp));
        emit IdentityRegistered(msg.sender, ipfsCid, block.timestamp);
    }

    function updateIdentity(string calldata ipfsCid, bytes32 metadataHash) external {
        require(identities[msg.sender].exists, "No identity");
        identities[msg.sender].ipfsCid = ipfsCid;
        identities[msg.sender].metadataHash = metadataHash;
        identities[msg.sender].status = Status.Pending;
        identities[msg.sender].updatedAt = block.timestamp;
        history[msg.sender].push(VerificationRecord(msg.sender, msg.sender, Status.Pending, "Identity updated", block.timestamp));
        emit IdentityUpdated(msg.sender, ipfsCid, block.timestamp);
    }

    function verifyIdentity(address user, string calldata note) external onlyVerifier {
        require(identities[user].exists, "No identity");
        identities[user].status = Status.Verified; identities[user].updatedAt = block.timestamp;
        history[user].push(VerificationRecord(user, msg.sender, Status.Verified, note, block.timestamp));
        emit IdentityVerified(user, msg.sender, block.timestamp);
    }

    function revokeIdentity(address user, string calldata reason) external onlyVerifier {
        require(identities[user].exists, "No identity");
        identities[user].status = Status.Revoked; identities[user].updatedAt = block.timestamp;
        history[user].push(VerificationRecord(user, msg.sender, Status.Revoked, reason, block.timestamp));
        emit IdentityRevoked(user, msg.sender, reason, block.timestamp);
    }

    /// @notice Anchor a Verifiable Credential hash on-chain so anyone can check it was issued and not tampered with.
    function anchorCredential(bytes32 vcHash) external {
        require(identities[msg.sender].exists, "No identity");
        require(credentialAnchors[vcHash] == address(0), "Already anchored");
        credentialAnchors[vcHash] = msg.sender;
        emit CredentialAnchored(msg.sender, vcHash, block.timestamp);
    }
    function isCredentialAnchored(bytes32 vcHash) external view returns (bool) { return credentialAnchors[vcHash] != address(0); }

    function getIdentity(address user) external view returns (Identity memory) { return identities[user]; }
    function getHistory(address user) external view returns (VerificationRecord[] memory) { return history[user]; }
    function getHistoryLength(address user) external view returns (uint256) { return history[user].length; }
    function isVerified(address user) external view returns (bool) { return identities[user].status == Status.Verified; }
    function totalUsers() external view returns (uint256) { return registeredUsers.length; }
    function getRegisteredUsers(uint256 offset, uint256 limit) external view returns (address[] memory out) {
        uint256 n = registeredUsers.length; if (offset >= n) return new address[](0);
        uint256 end = offset + limit; if (end > n) end = n;
        out = new address[](end - offset);
        for (uint256 i = offset; i < end; i++) out[i - offset] = registeredUsers[i];
    }
    function didOf(address user) external pure returns (string memory) { return string(abi.encodePacked("did:ethr:", toHex(user))); }
    function toHex(address a) internal pure returns (string memory) {
        bytes memory b = abi.encodePacked(a); bytes memory hc = "0123456789abcdef"; bytes memory s = new bytes(42);
        s[0] = "0"; s[1] = "x";
        for (uint i = 0; i < 20; i++) { s[2+i*2] = hc[uint8(b[i]) >> 4]; s[3+i*2] = hc[uint8(b[i]) & 0x0f]; }
        return string(s);
    }
}
