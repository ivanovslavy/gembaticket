// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import "@openzeppelin/contracts-upgradeable/token/ERC721/ERC721Upgradeable.sol";
import "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import "@openzeppelin/contracts-upgradeable/utils/ReentrancyGuardUpgradeable.sol";
import "@openzeppelin/contracts-upgradeable/utils/cryptography/EIP712Upgradeable.sol";
import "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

interface IGembaRegistryV4 {
    function admin() external view returns (address);
    function mintSigner() external view returns (address);
}

/// @title EventContract721V4 — GembaTicket ERC-721 event contract, audit 3 (08.12.2026)
/// @notice NON-CUSTODIAL: no payments here (GembaPay, off-chain). One token = one ticket's keepsake. The NFT is a memento,
///         never the entry right (the door decides in the GembaTicket database).
/// @dev Cloned per event (EIP-1167) by PlatformRegistryV4. Changes against V3 (audit 3):
///      H-2  claims are EIP-712 typed data bound to chainId + this contract + recipient + a deadline; the mint signer is
///           read from the REGISTRY (one rotation for every event) — there is no per-clone mint signer any more.
///      M-1  a ticket already used at the door is minted as "used" (activated) — the chain says what happened.
///      M-6  claiming does NOT depend on the sale switch or the event's end — a bought ticket's keepsake can always be
///           taken (not after a cancellation).
///      M-7  the platform roles (operator, platform, relayer) are set by the registry admin (cold key) only — an owner,
///           including an organizer after an ownership transfer, cannot remove them; no renounce.
///      M-8  every role and the owner are set in initialize(), in the same transaction as the clone.
///      L-7  a cancellation unlocks transfers; activation only for a minted token of a live event, once; activatedBy = holder.
///      L-8  the holder can burn the keepsake.
///      L-6  the template itself can never be initialized (constructor).
contract EventContract721V4 is Initializable, ERC721Upgradeable, ReentrancyGuardUpgradeable, EIP712Upgradeable {
    // ── errors ──
    error NotOwner();
    error NotPlatform();
    error NotRegistryAdmin();
    error NotOwnerOrPlatform();
    error NotOwnerOrOperator();
    error EventCanceled();
    error EventEnded();
    error EventAlreadyEnded();
    error MaxSupplyReached();
    error TransferLocked();
    error AlreadyActivated();
    error InvalidAddress();
    error InvalidSignature();
    error SignatureExpired();
    error AlreadyClaimed();
    error SetupAlreadyComplete();
    error AlreadyExecuted();
    error NotRelayer();
    error RelayerDisabled();
    error NotTokenHolder();

    // ── events (TicketClaimed / TicketActivated keep the V3 signatures — the indexer reads both versions) ──
    event TicketClaimed(address indexed claimer, uint256 indexed tokenId, bytes32 claimHash);
    event TicketActivated(uint256 indexed tokenId, address indexed holder);
    event GaslessClaim(address indexed recipient, uint256 indexed tokenId, bytes32 claimHash, address indexed relayer);
    event EventCanceledEvent(uint256 timestamp);
    event EventEndedEvent(uint256 timestamp);
    event SaleToggled(bool active);
    event BaseURIUpdated(string newURI);
    event RolesUpdated(address platform, address operator, address relayer);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event SupplyIncreased(uint256 addedSupply, uint256 newMaxSupply);
    event SetupCompleted(uint256 timestamp);
    event TicketBurned(uint256 indexed tokenId, address indexed holder);

    bytes32 public constant CLAIM_TYPEHASH =
        keccak256("Claim(address recipient,bytes32 claimHash,uint256 typeId,bool used,uint256 deadline)");

    // ── roles ──
    address public owner;      // cold owner key (or the organizer after an ownership transfer)
    address public operator;   // platform: day-to-day ops for the organizer (paid actions, token URIs)
    address public platform;   // platform: setup, activation at the door, one-time emergency end/cancel
    address public relayer;    // platform: broadcasts gasless claims
    address public registry;   // PlatformRegistryV4 — the mint signer and the admin live there

    // ── event ──
    string  public eventName;
    string  private _baseTokenURI;
    uint256 public maxSupply;
    uint256 public totalMinted;
    uint256 public totalBurned;
    bool public saleActive;
    bool public isEventCanceled;
    bool public isEventEnded;
    bool public setupComplete;
    mapping(bytes4 => bool) private _platformActionUsed;

    // ── tickets ──
    mapping(uint256 => bool)    public ticketActivated;
    mapping(uint256 => address) public activatedBy;
    mapping(bytes32 => bool)    public usedClaims;
    mapping(uint256 => string)  private _tokenURIs;

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor() { _disableInitializers(); } // L-6: the template is never initializable

    function initialize(
        string calldata _eventName,
        string calldata _uri,
        uint256 _maxSupply,
        address _owner,
        address _platform,
        address _operator,
        address _relayer,
        address _registry
    ) external initializer {
        if (_owner == address(0) || _platform == address(0) || _operator == address(0) || _registry == address(0)) revert InvalidAddress();
        __ERC721_init(_eventName, "GTKT");
        __ReentrancyGuard_init();
        __EIP712_init("GembaTicket", "4");
        eventName     = _eventName;
        _baseTokenURI = _uri;
        maxSupply     = _maxSupply;
        owner         = _owner;
        platform      = _platform;
        operator      = _operator;
        relayer       = _relayer;
        registry      = _registry;
        emit OwnershipTransferred(address(0), _owner);
        emit RolesUpdated(_platform, _operator, _relayer);
    }

    // ── setup (platform, until completeSetup) ──
    function enableSale() external onlyPlatformSetup {
        if (isEventCanceled) revert EventCanceled();
        saleActive = true;
        emit SaleToggled(true);
    }
    function setBaseURI(string calldata _newBaseURI) external onlyPlatformSetup {
        _baseTokenURI = _newBaseURI;
        emit BaseURIUpdated(_newBaseURI);
    }
    function completeSetup() external onlyPlatformSetup {
        setupComplete = true;
        emit SetupCompleted(block.timestamp);
    }

    // ── claim ──
    /// @notice The digest the mint signer signs (EIP-712). typeId is always 0 for ERC-721.
    function claimDigest(address _recipient, bytes32 _claimHash, bool _used, uint256 _deadline) public view returns (bytes32) {
        return _hashTypedDataV4(keccak256(abi.encode(CLAIM_TYPEHASH, _recipient, _claimHash, uint256(0), _used, _deadline)));
    }

    /// @notice The holder claims for itself (pays its own gas).
    function claimTicket(bytes32 _claimHash, bool _used, uint256 _deadline, bytes calldata _signature) external nonReentrant {
        _claim(msg.sender, _claimHash, _used, _deadline, _signature);
    }

    /// @notice Gasless: the platform relayer mints to the holder. The signature binds the recipient.
    function claimTicketFor(address _recipient, bytes32 _claimHash, bool _used, uint256 _deadline, bytes calldata _signature)
        external onlyRelayer nonReentrant
    {
        uint256 tokenId = _claim(_recipient, _claimHash, _used, _deadline, _signature);
        emit GaslessClaim(_recipient, tokenId, _claimHash, msg.sender);
    }

    function _claim(address _recipient, bytes32 _claimHash, bool _used, uint256 _deadline, bytes calldata _signature)
        internal returns (uint256 tokenId)
    {
        if (_recipient == address(0)) revert InvalidAddress();
        if (isEventCanceled) revert EventCanceled();          // M-6: the only lifecycle gate — sale/end do NOT block a keepsake
        if (block.timestamp > _deadline) revert SignatureExpired();
        if (usedClaims[_claimHash]) revert AlreadyClaimed();
        if (totalMinted >= maxSupply) revert MaxSupplyReached();
        address signer = IGembaRegistryV4(registry).mintSigner();
        if (signer == address(0)) revert InvalidSignature();  // revoked by the registry admin
        (address rec, ECDSA.RecoverError err, ) = ECDSA.tryRecover(claimDigest(_recipient, _claimHash, _used, _deadline), _signature);
        if (err != ECDSA.RecoverError.NoError || rec != signer) revert InvalidSignature();

        usedClaims[_claimHash] = true;
        tokenId = ++totalMinted;
        if (_used) {                                           // M-1: a ticket already used at the door is minted as used
            ticketActivated[tokenId] = true;
            activatedBy[tokenId] = _recipient;
        }
        _mint(_recipient, tokenId);                            // I-9: no receiver callback — an EOA or contract simply receives it
        emit TicketClaimed(_recipient, tokenId, _claimHash);
        if (_used) emit TicketActivated(tokenId, _recipient);
    }

    // ── the door ──
    /// @notice First scan of a minted ticket (platform). L-7: only for a live event, once, records the holder.
    function activateTicket(uint256 _tokenId) external onlyPlatform {
        address holder = _requireOwned(_tokenId);
        if (isEventCanceled) revert EventCanceled();
        if (isEventEnded) revert EventEnded();
        if (ticketActivated[_tokenId]) revert AlreadyActivated();
        ticketActivated[_tokenId] = true;
        activatedBy[_tokenId] = holder;
        emit TicketActivated(_tokenId, holder);
    }

    /// @notice L-8: the holder can burn its keepsake.
    function burn(uint256 _tokenId) external {
        address holder = _requireOwned(_tokenId);
        if (holder != msg.sender && !isApprovedForAll(holder, msg.sender) && getApproved(_tokenId) != msg.sender) revert NotTokenHolder();
        totalBurned++;
        _burn(_tokenId);
        emit TicketBurned(_tokenId, holder);
    }

    /// @dev An activated ticket is locked until the event is over — ended OR canceled (L-7). Mint and burn are never locked.
    function _update(address to, uint256 tokenId, address auth) internal override returns (address) {
        address from = _ownerOf(tokenId);
        if (from != address(0) && to != address(0) && ticketActivated[tokenId] && !isEventEnded && !isEventCanceled) revert TransferLocked();
        return super._update(to, tokenId, auth);
    }

    // ── day-to-day (owner or operator) ──
    function toggleSale() external onlyOwnerOrOperator {
        if (isEventCanceled) revert EventCanceled();
        if (isEventEnded) revert EventEnded();
        saleActive = !saleActive;
        emit SaleToggled(saleActive);
    }
    /// @notice Explicit state (L-11): sending it twice has the same result.
    function setSaleActive(bool _active) external onlyOwnerOrOperator {
        if (isEventCanceled) revert EventCanceled();
        if (isEventEnded) revert EventEnded();
        saleActive = _active;
        emit SaleToggled(_active);
    }
    function increaseSupply(uint256 _additional) external onlyOwnerOrOperator {
        maxSupply += _additional;
        emit SupplyIncreased(_additional, maxSupply);
    }
    function setTokenURI(uint256 _tokenId, string calldata _uri) external onlyOwnerOrOperator {
        _tokenURIs[_tokenId] = _uri;
    }
    function updateBaseURI(string calldata _newBaseURI) external onlyOwnerOrOperator {
        _baseTokenURI = _newBaseURI;
        emit BaseURIUpdated(_newBaseURI);
    }

    // ── lifecycle ──
    function cancelEvent() external onlyOwnerOrPlatformOnce {
        if (isEventEnded) revert EventAlreadyEnded();
        if (isEventCanceled) revert EventCanceled();
        isEventCanceled = true;
        saleActive = false;
        emit EventCanceledEvent(block.timestamp);
    }
    function endEvent() external onlyOwnerOrPlatformOnce {
        if (isEventCanceled) revert EventCanceled();
        if (isEventEnded) revert EventAlreadyEnded();
        isEventEnded = true;
        saleActive = false;
        emit EventEndedEvent(block.timestamp);
    }

    // ── roles: the registry admin (cold key) only — M-7 ──
    function setRoles(address _platform, address _operator, address _relayer) external onlyRegistryAdmin {
        if (_platform == address(0) || _operator == address(0)) revert InvalidAddress();
        platform = _platform;
        operator = _operator;
        relayer  = _relayer; // address(0) disables gasless claims (holders can still claim themselves)
        emit RolesUpdated(_platform, _operator, _relayer);
    }
    function transferOwnership(address _newOwner) external onlyOwner {
        if (_newOwner == address(0)) revert InvalidAddress();
        emit OwnershipTransferred(owner, _newOwner);
        owner = _newOwner;
    }

    // ── views ──
    function mintSigner() external view returns (address) { return IGembaRegistryV4(registry).mintSigner(); }
    function tokenURI(uint256 _tokenId) public view override returns (string memory) {
        _requireOwned(_tokenId);
        if (bytes(_tokenURIs[_tokenId]).length > 0) return _tokenURIs[_tokenId];
        return super.tokenURI(_tokenId);
    }
    function _baseURI() internal view override returns (string memory) { return _baseTokenURI; }
    function getTicketInfo(uint256 _tokenId) external view returns (bool activated, address holder, bool exists) {
        activated = ticketActivated[_tokenId];
        holder    = activatedBy[_tokenId];
        exists    = _ownerOf(_tokenId) != address(0);
    }
    function getEventInfo() external view returns (string memory name_, uint256 supply, uint256 minted, bool sale, bool canceled, bool ended) {
        return (eventName, maxSupply, totalMinted, saleActive, isEventCanceled, isEventEnded);
    }
    function version() external pure returns (string memory) { return "4"; }

    // ── modifiers ──
    modifier onlyOwner() { if (msg.sender != owner) revert NotOwner(); _; }
    modifier onlyPlatform() { if (msg.sender != platform) revert NotPlatform(); _; }
    modifier onlyRegistryAdmin() { if (msg.sender != IGembaRegistryV4(registry).admin()) revert NotRegistryAdmin(); _; }
    modifier onlyOwnerOrOperator() { if (msg.sender != owner && msg.sender != operator) revert NotOwnerOrOperator(); _; }
    modifier onlyRelayer() {
        if (relayer == address(0)) revert RelayerDisabled();
        if (msg.sender != relayer) revert NotRelayer();
        _;
    }
    modifier onlyPlatformSetup() {
        if (msg.sender != platform) revert NotPlatform();
        if (setupComplete) revert SetupAlreadyComplete();
        _;
    }
    modifier onlyOwnerOrPlatformOnce() {
        if (msg.sender == owner) {
            _;
        } else if (msg.sender == platform) {
            if (_platformActionUsed[msg.sig]) revert AlreadyExecuted();
            _platformActionUsed[msg.sig] = true;
            _;
        } else {
            revert NotOwnerOrPlatform();
        }
    }
}
