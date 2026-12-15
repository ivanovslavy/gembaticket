// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import "@openzeppelin/contracts-upgradeable/token/ERC1155/ERC1155Upgradeable.sol";
import "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import "@openzeppelin/contracts-upgradeable/utils/ReentrancyGuardUpgradeable.sol";
import "@openzeppelin/contracts-upgradeable/utils/cryptography/EIP712Upgradeable.sol";
import "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

interface IGembaRegistryV4b {
    function admin() external view returns (address);
    function mintSigner() external view returns (address);
}

/// @title EventContract1155V4 — GembaTicket ERC-1155 event contract (ticket types / zones), audit 3 (08.12.2026)
/// @notice Every ticket is its own token id (amount 1). The same audit-3 changes as EventContract721V4 (H-2, M-1, M-6, M-7,
///         M-8, L-7, L-8, L-6) plus: L-9 uri() maps a token to ITS type (no overlap of type ids and token ids); L-10 the global
///         cap is always the sum of the types, and a type with supply 0 is refused.
contract EventContract1155V4 is Initializable, ERC1155Upgradeable, ReentrancyGuardUpgradeable, EIP712Upgradeable {
    error NotOwner();
    error NotPlatform();
    error NotRegistryAdmin();
    error NotOwnerOrPlatform();
    error NotOwnerOrOperator();
    error EventCanceled();
    error EventEnded();
    error EventAlreadyEnded();
    error MaxSupplyReached();
    error TypeMaxSupplyReached();
    error InvalidTicketType();
    error TicketTypeExists();
    error ZeroSupply();
    error NonexistentToken();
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

    event TicketClaimed(address indexed claimer, uint256 indexed tokenId, uint256 ticketTypeId, bytes32 claimHash);
    event TicketActivated(uint256 indexed tokenId, address indexed holder);
    event GaslessClaim(address indexed recipient, uint256 indexed tokenId, bytes32 claimHash, address indexed relayer);
    event TicketTypeCreated(uint256 indexed typeId, string name, uint256 maxSupply, uint256 zoneLevel);
    event TicketTypeSupplyIncreased(uint256 indexed typeId, uint256 added, uint256 newMaxSupply);
    event TicketTypeToggled(uint256 indexed typeId, bool active);
    event EventCanceledEvent(uint256 timestamp);
    event EventEndedEvent(uint256 timestamp);
    event SaleToggled(bool active);
    event RolesUpdated(address platform, address operator, address relayer);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event SetupCompleted(uint256 timestamp);
    event TicketBurned(uint256 indexed tokenId, address indexed holder);

    bytes32 public constant CLAIM_TYPEHASH =
        keccak256("Claim(address recipient,bytes32 claimHash,uint256 typeId,bool used,uint256 deadline)");

    struct TicketType {
        string  name;
        uint256 maxSupply;
        uint256 minted;
        uint256 zoneLevel;
        bool    active;    // on sale (the storefront's switch) — it does NOT block claiming a bought ticket (M-6)
    }

    address public owner;
    address public operator;
    address public platform;
    address public relayer;
    address public registry;

    string  public eventName;
    uint256 public totalMinted;
    uint256 public totalBurned;
    uint256 public maxSupply;          // L-10: always the sum of the types' maxSupply
    bool public saleActive;
    bool public isEventCanceled;
    bool public isEventEnded;
    bool public setupComplete;
    mapping(bytes4 => bool) private _platformActionUsed;

    mapping(uint256 => TicketType) public ticketTypes;
    uint256 public ticketTypeCount;
    mapping(uint256 => uint256) public ticketType;        // tokenId => typeId
    mapping(uint256 => address) public holderOf;          // tokenId => current holder (amount is always 1)
    mapping(uint256 => bool)    public ticketActivated;
    mapping(uint256 => address) public activatedBy;
    mapping(bytes32 => bool)    public usedClaims;
    mapping(uint256 => string)  private _typeURIs;

    function name() external view returns (string memory) { return eventName; }
    function symbol() external pure returns (string memory) { return "GTKT"; }

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor() { _disableInitializers(); }

    function initialize(
        string calldata _eventName,
        string calldata _uri,
        uint256 /* _maxSupply — L-10: the cap is the sum of the types, built as they are created */,
        address _owner,
        address _platform,
        address _operator,
        address _relayer,
        address _registry
    ) external initializer {
        if (_owner == address(0) || _platform == address(0) || _operator == address(0) || _registry == address(0)) revert InvalidAddress();
        __ERC1155_init(_uri);
        __ReentrancyGuard_init();
        __EIP712_init("GembaTicket", "4");
        eventName = _eventName;
        owner     = _owner;
        platform  = _platform;
        operator  = _operator;
        relayer   = _relayer;
        registry  = _registry;
        emit OwnershipTransferred(address(0), _owner);
        emit RolesUpdated(_platform, _operator, _relayer);
    }

    // ── setup ──
    function createTicketType(uint256 _typeId, string calldata _name, uint256 _typeMaxSupply, uint256 _zoneLevel) external onlyPlatformSetup {
        _addType(_typeId, _name, _typeMaxSupply, _zoneLevel);
    }
    function enableSale() external onlyPlatformSetup {
        if (isEventCanceled) revert EventCanceled();
        saleActive = true;
        emit SaleToggled(true);
    }
    function setBaseURI(string calldata _newURI) external onlyPlatformSetup { _setURI(_newURI); }
    function completeSetup() external onlyPlatformSetup {
        setupComplete = true;
        emit SetupCompleted(block.timestamp);
    }

    function _addType(uint256 _typeId, string calldata _name, uint256 _typeMaxSupply, uint256 _zoneLevel) internal {
        if (_typeMaxSupply == 0) revert ZeroSupply();                 // L-10
        if (ticketTypes[_typeId].maxSupply != 0) revert TicketTypeExists();
        ticketTypes[_typeId] = TicketType({ name: _name, maxSupply: _typeMaxSupply, minted: 0, zoneLevel: _zoneLevel, active: true });
        ticketTypeCount++;
        maxSupply += _typeMaxSupply;                                  // L-10: one rule for every path
        emit TicketTypeCreated(_typeId, _name, _typeMaxSupply, _zoneLevel);
    }

    // ── claim ──
    function claimDigest(address _recipient, bytes32 _claimHash, uint256 _typeId, bool _used, uint256 _deadline) public view returns (bytes32) {
        return _hashTypedDataV4(keccak256(abi.encode(CLAIM_TYPEHASH, _recipient, _claimHash, _typeId, _used, _deadline)));
    }
    function claimTicket(uint256 _typeId, bytes32 _claimHash, bool _used, uint256 _deadline, bytes calldata _signature) external nonReentrant {
        _claim(msg.sender, _typeId, _claimHash, _used, _deadline, _signature);
    }
    function claimTicketFor(address _recipient, uint256 _typeId, bytes32 _claimHash, bool _used, uint256 _deadline, bytes calldata _signature)
        external onlyRelayer nonReentrant
    {
        uint256 tokenId = _claim(_recipient, _typeId, _claimHash, _used, _deadline, _signature);
        emit GaslessClaim(_recipient, tokenId, _claimHash, msg.sender);
    }
    function _claim(address _recipient, uint256 _typeId, bytes32 _claimHash, bool _used, uint256 _deadline, bytes calldata _signature)
        internal returns (uint256 tokenId)
    {
        if (_recipient == address(0)) revert InvalidAddress();
        if (isEventCanceled) revert EventCanceled();                 // M-6: not saleActive, not the type's switch, not the end
        if (block.timestamp > _deadline) revert SignatureExpired();
        if (usedClaims[_claimHash]) revert AlreadyClaimed();
        TicketType storage tt = ticketTypes[_typeId];
        if (tt.maxSupply == 0) revert InvalidTicketType();
        if (tt.minted >= tt.maxSupply) revert TypeMaxSupplyReached();
        if (totalMinted >= maxSupply) revert MaxSupplyReached();
        address signer = IGembaRegistryV4b(registry).mintSigner();
        if (signer == address(0)) revert InvalidSignature();
        (address rec, ECDSA.RecoverError err, ) = ECDSA.tryRecover(claimDigest(_recipient, _claimHash, _typeId, _used, _deadline), _signature);
        if (err != ECDSA.RecoverError.NoError || rec != signer) revert InvalidSignature();

        usedClaims[_claimHash] = true;
        tokenId = ++totalMinted;
        tt.minted++;
        ticketType[tokenId] = _typeId;
        if (_used) { ticketActivated[tokenId] = true; activatedBy[tokenId] = _recipient; }   // M-1
        _mintNoCallback(_recipient, tokenId);
        emit TicketClaimed(_recipient, tokenId, _typeId, _claimHash);
        if (_used) emit TicketActivated(tokenId, _recipient);
    }

    /// @dev I-9: mint without the onERC1155Received callback (a contract recipient cannot make the relayer pay for reverts).
    function _mintNoCallback(address to, uint256 id) internal {
        uint256[] memory ids = new uint256[](1);
        uint256[] memory values = new uint256[](1);
        ids[0] = id; values[0] = 1;
        _update(address(0), to, ids, values);
    }

    // ── the door ──
    function activateTicket(uint256 _tokenId) external onlyPlatform {
        address holder = holderOf[_tokenId];
        if (holder == address(0)) revert NonexistentToken();
        if (isEventCanceled) revert EventCanceled();
        if (isEventEnded) revert EventEnded();
        if (ticketActivated[_tokenId]) revert AlreadyActivated();
        ticketActivated[_tokenId] = true;
        activatedBy[_tokenId] = holder;                                // L-7: the holder, not the platform
        emit TicketActivated(_tokenId, holder);
    }

    function burn(uint256 _tokenId) external {
        address holder = holderOf[_tokenId];
        if (holder == address(0)) revert NonexistentToken();
        if (holder != msg.sender && !isApprovedForAll(holder, msg.sender)) revert NotTokenHolder();
        totalBurned++;
        _burn(holder, _tokenId, 1);
        emit TicketBurned(_tokenId, holder);
    }

    function _update(address from, address to, uint256[] memory ids, uint256[] memory values) internal override {
        for (uint256 i = 0; i < ids.length; i++) {
            if (from != address(0) && to != address(0) && ticketActivated[ids[i]] && !isEventEnded && !isEventCanceled) revert TransferLocked();
            if (values[i] > 0) holderOf[ids[i]] = to;                  // amount is always 1
        }
        super._update(from, to, ids, values);
    }

    // ── day-to-day ──
    function toggleSale() external onlyOwnerOrOperator {
        if (isEventCanceled) revert EventCanceled();
        if (isEventEnded) revert EventEnded();
        saleActive = !saleActive;
        emit SaleToggled(saleActive);
    }
    function setSaleActive(bool _active) external onlyOwnerOrOperator {
        if (isEventCanceled) revert EventCanceled();
        if (isEventEnded) revert EventEnded();
        saleActive = _active;
        emit SaleToggled(_active);
    }
    function toggleTicketType(uint256 _typeId) external onlyOwnerOrOperator {
        if (ticketTypes[_typeId].maxSupply == 0) revert InvalidTicketType();
        ticketTypes[_typeId].active = !ticketTypes[_typeId].active;
        emit TicketTypeToggled(_typeId, ticketTypes[_typeId].active);
    }
    function setTicketTypeActive(uint256 _typeId, bool _active) external onlyOwnerOrOperator {
        if (ticketTypes[_typeId].maxSupply == 0) revert InvalidTicketType();
        ticketTypes[_typeId].active = _active;
        emit TicketTypeToggled(_typeId, _active);
    }
    function increaseTypeSupply(uint256 _typeId, uint256 _additional) external onlyOwnerOrOperator {
        if (ticketTypes[_typeId].maxSupply == 0) revert InvalidTicketType();
        if (_additional == 0) revert ZeroSupply();
        ticketTypes[_typeId].maxSupply += _additional;
        maxSupply += _additional;
        emit TicketTypeSupplyIncreased(_typeId, _additional, ticketTypes[_typeId].maxSupply);
    }
    function addTicketType(uint256 _typeId, string calldata _name, uint256 _typeMaxSupply, uint256 _zoneLevel) external onlyOwnerOrOperator {
        _addType(_typeId, _name, _typeMaxSupply, _zoneLevel);
    }
    function setTypeURI(uint256 _typeId, string calldata _typeUri) external onlyOwnerOrOperator {
        if (ticketTypes[_typeId].maxSupply == 0) revert InvalidTicketType();
        _typeURIs[_typeId] = _typeUri;
    }
    function setURI(string calldata _newURI) external onlyOwnerOrOperator { _setURI(_newURI); }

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

    // ── roles (registry admin = cold key) ──
    function setRoles(address _platform, address _operator, address _relayer) external onlyRegistryAdmin {
        if (_platform == address(0) || _operator == address(0)) revert InvalidAddress();
        platform = _platform; operator = _operator; relayer = _relayer;
        emit RolesUpdated(_platform, _operator, _relayer);
    }
    function transferOwnership(address _newOwner) external onlyOwner {
        if (_newOwner == address(0)) revert InvalidAddress();
        emit OwnershipTransferred(owner, _newOwner);
        owner = _newOwner;
    }

    // ── views ──
    function mintSigner() external view returns (address) { return IGembaRegistryV4b(registry).mintSigner(); }
    /// @notice L-9: a token's URI is its OWN type's URI (else the base). Type ids are not looked up as token ids.
    function uri(uint256 _tokenId) public view override returns (string memory) {
        if (_tokenId > 0 && _tokenId <= totalMinted) {
            string memory t = _typeURIs[ticketType[_tokenId]];
            if (bytes(t).length > 0) return t;
        }
        return super.uri(_tokenId);
    }
    function typeURI(uint256 _typeId) external view returns (string memory) { return _typeURIs[_typeId]; }
    function getTicketInfo(uint256 _tokenId) external view returns (bool activated, address activator, uint256 typeId, uint256 zoneLevel, bool exists) {
        activated = ticketActivated[_tokenId];
        activator = activatedBy[_tokenId];
        typeId    = ticketType[_tokenId];
        zoneLevel = ticketTypes[typeId].zoneLevel;
        exists    = holderOf[_tokenId] != address(0);
    }
    function getEventInfo() external view returns (string memory name_, uint256 supply, uint256 minted, bool sale, bool canceled, bool ended) {
        return (eventName, maxSupply, totalMinted, saleActive, isEventCanceled, isEventEnded);
    }
    function version() external pure returns (string memory) { return "4"; }

    modifier onlyOwner() { if (msg.sender != owner) revert NotOwner(); _; }
    modifier onlyPlatform() { if (msg.sender != platform) revert NotPlatform(); _; }
    modifier onlyRegistryAdmin() { if (msg.sender != IGembaRegistryV4b(registry).admin()) revert NotRegistryAdmin(); _; }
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
