// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

interface IERC20Minimal {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
}

/// @title Emporos pay-on-delivery escrow
/// @notice A shop locks cNGN for an order. The supplier sees the money is there and delivers.
///         The shop confirms delivery to release it, or it releases automatically after a
///         deadline unless the shop disputes. Every outcome updates the supplier's public
///         on-chain track record, which any shop or agent can read.
contract EmporosEscrow {
    enum Status {
        None,
        Funded,
        Released,
        Refunded,
        Disputed
    }

    struct Deal {
        address buyer;
        address supplier;
        uint128 amount;
        uint64 fundedAt;
        uint64 releaseAt;
        Status status;
    }

    /// @notice Supplier track record. Only changed by deal outcomes in this contract.
    struct Record {
        uint32 completed;   // deals paid out to the supplier (confirmed + auto-released + won disputes)
        uint32 confirmed;   // deals the buyer explicitly confirmed as delivered
        uint32 disputed;    // deals the buyer disputed
        uint32 refunded;    // deals refunded to the buyer (supplier cancelled or lost a dispute)
        uint128 volume;     // total token units paid out to the supplier
    }

    uint64 public constant MAX_HOLD = 60 days;

    IERC20Minimal public immutable token;
    address public arbiter;
    uint256 public totalLocked;

    mapping(bytes32 => Deal) public deals;
    mapping(address => Record) public reputation;

    uint256 private locked = 1;

    event Funded(bytes32 indexed orderId, address indexed buyer, address indexed supplier, uint256 amount, uint64 releaseAt);
    event Released(bytes32 indexed orderId, address indexed supplier, uint256 amount, bool confirmedByBuyer);
    event Refunded(bytes32 indexed orderId, address indexed buyer, uint256 amount);
    event Disputed(bytes32 indexed orderId, address indexed buyer);
    event Resolved(bytes32 indexed orderId, bool paidSupplier);
    event ArbiterChanged(address indexed previous, address indexed next);

    error InvalidInput();
    error DealExists();
    error WrongStatus();
    error NotAllowed();
    error TooEarly();
    error TooLate();
    error InsufficientDeposit();
    error TransferFailed();
    error Reentrancy();

    modifier nonReentrant() {
        if (locked != 1) revert Reentrancy();
        locked = 2;
        _;
        locked = 1;
    }

    constructor(address token_, address arbiter_) {
        if (token_ == address(0) || arbiter_ == address(0)) revert InvalidInput();
        token = IERC20Minimal(token_);
        arbiter = arbiter_;
        emit ArbiterChanged(address(0), arbiter_);
    }

    // ---------------------------------------------------------------- funding

    /// @notice Lock `amount` for an order, pulled from the caller (needs a prior approve).
    function fund(bytes32 orderId, address supplier, uint256 amount, uint64 releaseAt) external nonReentrant {
        _create(orderId, supplier, amount, releaseAt);
        _pull(msg.sender, amount);
    }

    /// @notice Lock `amount` that the caller transferred to this contract in the same transaction
    ///         (smart wallets batch `token.transfer(escrow, amount)` + `open(...)` atomically).
    function open(bytes32 orderId, address supplier, uint256 amount, uint64 releaseAt) external nonReentrant {
        if (token.balanceOf(address(this)) < totalLocked + amount) revert InsufficientDeposit();
        _create(orderId, supplier, amount, releaseAt);
    }

    function _create(bytes32 orderId, address supplier, uint256 amount, uint64 releaseAt) private {
        if (orderId == bytes32(0) || supplier == address(0) || supplier == msg.sender) revert InvalidInput();
        if (amount == 0 || amount > type(uint128).max) revert InvalidInput();
        if (releaseAt <= block.timestamp || releaseAt > block.timestamp + MAX_HOLD) revert InvalidInput();
        if (deals[orderId].status != Status.None) revert DealExists();

        deals[orderId] = Deal({
            buyer: msg.sender,
            supplier: supplier,
            amount: uint128(amount),
            fundedAt: uint64(block.timestamp),
            releaseAt: releaseAt,
            status: Status.Funded
        });
        totalLocked += amount;
        emit Funded(orderId, msg.sender, supplier, amount, releaseAt);
    }

    // --------------------------------------------------------------- outcomes

    /// @notice Buyer confirms the goods arrived: the supplier is paid now.
    function confirmDelivery(bytes32 orderId) external nonReentrant {
        Deal storage deal = deals[orderId];
        if (deal.status != Status.Funded) revert WrongStatus();
        if (msg.sender != deal.buyer) revert NotAllowed();
        reputation[deal.supplier].confirmed += 1;
        _payout(orderId, deal, true);
    }

    /// @notice After the release time, anyone (usually the supplier) can release an undisputed deal.
    function claim(bytes32 orderId) external nonReentrant {
        Deal storage deal = deals[orderId];
        if (deal.status != Status.Funded) revert WrongStatus();
        if (block.timestamp < deal.releaseAt) revert TooEarly();
        _payout(orderId, deal, false);
    }

    /// @notice Supplier can't fulfil the order: the buyer gets the money back.
    function cancelBySupplier(bytes32 orderId) external nonReentrant {
        Deal storage deal = deals[orderId];
        if (deal.status != Status.Funded && deal.status != Status.Disputed) revert WrongStatus();
        if (msg.sender != deal.supplier) revert NotAllowed();
        _refund(orderId, deal);
    }

    /// @notice Buyer flags a problem before the release time. Funds freeze until the arbiter decides
    ///         (or the supplier cancels).
    function dispute(bytes32 orderId) external {
        Deal storage deal = deals[orderId];
        if (deal.status != Status.Funded) revert WrongStatus();
        if (msg.sender != deal.buyer) revert NotAllowed();
        if (block.timestamp >= deal.releaseAt) revert TooLate();
        deal.status = Status.Disputed;
        reputation[deal.supplier].disputed += 1;
        emit Disputed(orderId, msg.sender);
    }

    /// @notice Arbiter settles a disputed deal.
    function resolve(bytes32 orderId, bool paySupplier) external nonReentrant {
        if (msg.sender != arbiter) revert NotAllowed();
        Deal storage deal = deals[orderId];
        if (deal.status != Status.Disputed) revert WrongStatus();
        emit Resolved(orderId, paySupplier);
        if (paySupplier) _payout(orderId, deal, false);
        else _refund(orderId, deal);
    }

    function setArbiter(address next) external {
        if (msg.sender != arbiter) revert NotAllowed();
        if (next == address(0)) revert InvalidInput();
        emit ArbiterChanged(arbiter, next);
        arbiter = next;
    }

    // ------------------------------------------------------------------ views

    /// @notice Tokens sent to this contract that no deal has claimed yet.
    function unaccounted() external view returns (uint256) {
        uint256 balance = token.balanceOf(address(this));
        return balance > totalLocked ? balance - totalLocked : 0;
    }

    // -------------------------------------------------------------- internals

    function _payout(bytes32 orderId, Deal storage deal, bool confirmedByBuyer) private {
        uint256 amount = deal.amount;
        deal.status = Status.Released;
        totalLocked -= amount;
        Record storage record = reputation[deal.supplier];
        record.completed += 1;
        record.volume += uint128(amount);
        _push(deal.supplier, amount);
        emit Released(orderId, deal.supplier, amount, confirmedByBuyer);
    }

    function _refund(bytes32 orderId, Deal storage deal) private {
        uint256 amount = deal.amount;
        deal.status = Status.Refunded;
        totalLocked -= amount;
        reputation[deal.supplier].refunded += 1;
        _push(deal.buyer, amount);
        emit Refunded(orderId, deal.buyer, amount);
    }

    function _pull(address from, uint256 amount) private {
        (bool ok, bytes memory data) =
            address(token).call(abi.encodeWithSelector(IERC20Minimal.transferFrom.selector, from, address(this), amount));
        if (!ok || (data.length != 0 && !abi.decode(data, (bool)))) revert TransferFailed();
    }

    function _push(address to, uint256 amount) private {
        (bool ok, bytes memory data) =
            address(token).call(abi.encodeWithSelector(IERC20Minimal.transfer.selector, to, amount));
        if (!ok || (data.length != 0 && !abi.decode(data, (bool)))) revert TransferFailed();
    }
}
