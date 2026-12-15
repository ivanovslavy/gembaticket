// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import "@openzeppelin/contracts/proxy/Clones.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title PlatformRegistryV4 — GembaTicket event registry, audit 3 (08.12.2026)
/// @notice Creates the per-event contracts (EIP-1167 clones of the V4 templates) and holds the settings they share.
///         Changes against the live V3 registry:
///         H-1  the admin is the COLD key, handed over in two steps (propose → accept); the hot platform signer can only
///              create events. Replacing a template or setting a new mint signer waits TIMELOCK (48 h) and can be cancelled;
///              REVOKING the mint signer (a leak) is immediate — every claim stops until a new signer is in force.
///         H-2  one mint signer here for all V4 events (the clones read it) — one rotation, not one per clone.
///         M-8  every role and the owner are passed to initialize() in the same transaction as the clone.
///         L-5  an event id can be created once: a retry finds the existing clone instead of making a second one.
///         I-4  getEvents never underflows;  I-5  the CREATE2 salt is the event id, so predictEventAddress is exact.
///         I-3  no "multisig" pretending to be one: the registry holds no funds and has no treasury functions.
contract PlatformRegistryV4 is ReentrancyGuard {
    error NotAdmin();
    error NotPendingAdmin();
    error NotSigner();
    error InvalidAddress();
    error InvalidEventType();
    error Paused();
    error EventExists();
    error EventCreationFailed();
    error NothingProposed();
    error TimelockActive(uint256 readyAt);

    event EventCreated(address indexed eventAddress, address indexed organizer, uint256 eventType, string eventName, bytes32 paymentHash);
    event EventRegistered(bytes32 indexed eventId, address indexed eventAddress, uint256 eventType);
    event AdminProposed(address indexed pendingAdmin);
    event AdminUpdated(address newAdmin);
    event PlatformSignerUpdated(address newSigner);
    event RolesUpdated(address cloneOwner, address platform, address operator, address relayer);
    event MintSignerProposed(address newMintSigner, uint256 readyAt);
    event MintSignerUpdated(address newMintSigner);
    event MintSignerRevoked();
    event TemplateProposed(uint256 indexed eventType, address newTemplate, uint256 readyAt);
    event TemplateUpdated(uint256 indexed eventType, address oldTemplate, address newTemplate);
    event ProposalCancelled(bytes32 what);
    event PlatformPaused(bool paused);

    uint256 public constant TIMELOCK = 48 hours;

    address public admin;           // cold key
    address public pendingAdmin;
    address public platformSigner;  // hot key: createEvent only
    address public mintSigner;      // signs claims (off-chain only, no balance)

    // the roles every new clone gets (M-8)
    address public cloneOwner;      // cold owner key
    address public platformRole;    // setup + activation + one-time emergency
    address public operatorRole;    // day-to-day ops for organizers
    address public relayerRole;     // gasless claims

    address public erc721Template;
    address public erc1155Template;
    bool public isPaused;

    // timelocked proposals
    address public proposedMintSigner;  uint256 public mintSignerReadyAt;
    mapping(uint256 => address) public proposedTemplate;  mapping(uint256 => uint256) public templateReadyAt;

    address[] public allEvents;
    mapping(address => bool)    public isEvent;
    mapping(address => address) public eventOrganizer;
    mapping(bytes32 => address) public eventById;     // L-5

    constructor(
        address _admin, address _platformSigner, address _mintSigner,
        address _cloneOwner, address _platformRole, address _operatorRole, address _relayerRole,
        address _erc721Template, address _erc1155Template
    ) {
        if (_admin == address(0) || _platformSigner == address(0) || _mintSigner == address(0) || _cloneOwner == address(0)
            || _platformRole == address(0) || _operatorRole == address(0) || _erc721Template == address(0) || _erc1155Template == address(0)) revert InvalidAddress();
        admin = _admin; platformSigner = _platformSigner; mintSigner = _mintSigner;
        cloneOwner = _cloneOwner; platformRole = _platformRole; operatorRole = _operatorRole; relayerRole = _relayerRole;
        erc721Template = _erc721Template; erc1155Template = _erc1155Template;
    }

    // ── events ──
    function createEvent(
        uint256 _eventType, bytes32 _eventId, string calldata _eventName, string calldata _baseURI,
        uint256 _maxSupply, address _organizer, bytes32 _paymentHash
    ) external onlySigner nonReentrant returns (address eventAddress) {
        if (isPaused) revert Paused();
        if (_organizer == address(0) || _eventId == bytes32(0)) revert InvalidAddress();
        if (eventById[_eventId] != address(0)) revert EventExists();
        address template = _templateOf(_eventType);
        eventAddress = Clones.cloneDeterministic(template, _eventId);   // I-5: salt = event id
        allEvents.push(eventAddress);
        isEvent[eventAddress] = true;
        eventOrganizer[eventAddress] = _organizer;
        eventById[_eventId] = eventAddress;
        (bool ok, ) = eventAddress.call(abi.encodeWithSignature(
            "initialize(string,string,uint256,address,address,address,address,address)",
            _eventName, _baseURI, _maxSupply, cloneOwner, platformRole, operatorRole, relayerRole, address(this)));
        if (!ok) revert EventCreationFailed();
        emit EventCreated(eventAddress, _organizer, _eventType, _eventName, _paymentHash);
        emit EventRegistered(_eventId, eventAddress, _eventType);
    }

    function _templateOf(uint256 _eventType) internal view returns (address) {
        if (_eventType == 0) return erc721Template;
        if (_eventType == 1) return erc1155Template;
        revert InvalidEventType();
    }

    // ── admin: two-step hand-over ──
    function proposeAdmin(address _new) external onlyAdmin { if (_new == address(0)) revert InvalidAddress(); pendingAdmin = _new; emit AdminProposed(_new); }
    function acceptAdmin() external {
        if (msg.sender != pendingAdmin) revert NotPendingAdmin();
        admin = pendingAdmin; pendingAdmin = address(0);
        emit AdminUpdated(admin);
    }

    // ── settings ──
    function setPlatformSigner(address _new) external onlyAdmin { if (_new == address(0)) revert InvalidAddress(); platformSigner = _new; emit PlatformSignerUpdated(_new); }
    /// @notice Roles for FUTURE clones (existing clones change theirs with setRoles, also admin-only).
    function setCloneRoles(address _owner, address _platform, address _operator, address _relayer) external onlyAdmin {
        if (_owner == address(0) || _platform == address(0) || _operator == address(0)) revert InvalidAddress();
        cloneOwner = _owner; platformRole = _platform; operatorRole = _operator; relayerRole = _relayer;
        emit RolesUpdated(_owner, _platform, _operator, _relayer);
    }
    function togglePause() external onlyAdmin { isPaused = !isPaused; emit PlatformPaused(isPaused); }

    // ── mint signer: new one after the timelock; revoke at once ──
    function proposeMintSigner(address _new) external onlyAdmin {
        if (_new == address(0)) revert InvalidAddress();
        proposedMintSigner = _new; mintSignerReadyAt = block.timestamp + TIMELOCK;
        emit MintSignerProposed(_new, mintSignerReadyAt);
    }
    function executeMintSigner() external onlyAdmin {
        if (proposedMintSigner == address(0)) revert NothingProposed();
        if (block.timestamp < mintSignerReadyAt) revert TimelockActive(mintSignerReadyAt);
        mintSigner = proposedMintSigner; proposedMintSigner = address(0); mintSignerReadyAt = 0;
        emit MintSignerUpdated(mintSigner);
    }
    function revokeMintSigner() external onlyAdmin { mintSigner = address(0); emit MintSignerRevoked(); }
    function cancelMintSigner() external onlyAdmin { proposedMintSigner = address(0); mintSignerReadyAt = 0; emit ProposalCancelled("mintSigner"); }

    // ── templates: after the timelock ──
    function proposeTemplate(uint256 _eventType, address _new) external onlyAdmin {
        _templateOf(_eventType);
        if (_new == address(0) || _new.code.length == 0) revert InvalidAddress();
        proposedTemplate[_eventType] = _new; templateReadyAt[_eventType] = block.timestamp + TIMELOCK;
        emit TemplateProposed(_eventType, _new, templateReadyAt[_eventType]);
    }
    function executeTemplate(uint256 _eventType) external onlyAdmin {
        address n = proposedTemplate[_eventType];
        if (n == address(0)) revert NothingProposed();
        if (block.timestamp < templateReadyAt[_eventType]) revert TimelockActive(templateReadyAt[_eventType]);
        address old = _templateOf(_eventType);
        if (_eventType == 0) erc721Template = n; else erc1155Template = n;
        proposedTemplate[_eventType] = address(0); templateReadyAt[_eventType] = 0;
        emit TemplateUpdated(_eventType, old, n);
    }
    function cancelTemplate(uint256 _eventType) external onlyAdmin { proposedTemplate[_eventType] = address(0); templateReadyAt[_eventType] = 0; emit ProposalCancelled("template"); }

    // ── views ──
    function predictEventAddress(uint256 _eventType, bytes32 _eventId) external view returns (address) {
        return Clones.predictDeterministicAddress(_templateOf(_eventType), _eventId, address(this));
    }
    function totalEvents() external view returns (uint256) { return allEvents.length; }
    function getEvents(uint256 _offset, uint256 _limit) external view returns (address[] memory events) {
        uint256 len = allEvents.length;
        if (_offset >= len) return new address[](0);                    // I-4
        uint256 end = _offset + _limit > len ? len : _offset + _limit;
        events = new address[](end - _offset);
        for (uint256 i = _offset; i < end; i++) events[i - _offset] = allEvents[i];
    }
    function version() external pure returns (string memory) { return "4"; }

    modifier onlyAdmin() { if (msg.sender != admin) revert NotAdmin(); _; }
    modifier onlySigner() { if (msg.sender != platformSigner) revert NotSigner(); _; }
}
