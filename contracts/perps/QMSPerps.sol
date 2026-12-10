// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IPerpsCollateral {
    function decimals() external view returns (uint8);
    function balanceOf(address) external view returns (uint256);
    function transfer(address, uint256) external returns (bool);
    function transferFrom(address, address, uint256) external returns (bool);
}

interface IPerpsOracle {
    function price(uint8 market) external view returns (uint256 mark, uint256 timestamp);
}

/// Isolated-margin, cash-settled perpetuals for test collateral only.
/// One full notional of liquidity is reserved for each position's maximum profit.
contract QMSPerps {
    uint256 public constant UNIT = 1e18;
    uint256 public constant MAX_AGE = 20 minutes;
    uint256 public constant FUNDING_PERIOD = 8 hours;
    uint256 public constant MIN_MARGIN = 1e6;
    IPerpsCollateral public immutable collateral;
    IPerpsOracle public immutable oracle;
    address public immutable treasury;
    uint256 public lockedMargin;
    uint256 public reservedProfit;

    struct Book { uint128 longs; uint128 shorts; int256 index; uint64 updated; }
    struct Position { uint96 margin; uint96 notional; uint96 entry; bool isLong; int256 fundingEntry; }
    mapping(uint8 => Book) public books;
    mapping(address => mapping(uint8 => Position)) public positions;
    event Opened(address indexed trader, uint8 indexed market, bool isLong, uint256 margin, uint256 notional, uint256 mark);
    event Closed(address indexed trader, uint8 indexed market, uint256 mark, uint256 payout, address liquidator, uint256 reward);
    event ReserveWithdrawn(address indexed treasury, uint256 amount);

    constructor(address token, address feed) {
        require(block.chainid == 19480 || block.chainid == 31337, "Testnet only");
        require(token.code.length > 0 && feed.code.length > 0, "Missing contract");
        collateral = IPerpsCollateral(token);
        require(collateral.decimals() == 6, "Expected six-decimal USDT");
        oracle = IPerpsOracle(feed);
        treasury = msg.sender;
    }

    function freeReserve() public view returns (uint256) {
        return collateral.balanceOf(address(this)) - lockedMargin - reservedProfit;
    }

    function withdrawReserve(uint256 amount) external {
        require(msg.sender == treasury && amount <= freeReserve(), "Unavailable reserve");
        require(collateral.transfer(treasury, amount), "Transfer failed");
        emit ReserveWithdrawn(treasury, amount);
    }

    function markPrice(uint8 market) public view returns (uint256 mark) {
        require(market < 2, "Unknown market");
        uint256 timestamp;
        (mark, timestamp) = oracle.price(market);
        require(mark > 0 && mark <= type(uint96).max, "Oracle warming up");
        require(timestamp <= block.timestamp && block.timestamp - timestamp <= MAX_AGE, "Stale oracle");
    }

    // Signed long funding per unit of notional over eight hours, scaled by 1e18.
    // At full imbalance the crowded side pays 0.10% per period.
    function fundingRate(uint8 market) public view returns (int256) {
        Book storage b = books[market];
        int256 total = int256(uint256(b.longs) + b.shorts);
        if (total == 0) return 0;
        return (int256(uint256(b.longs)) - int256(uint256(b.shorts))) * 1e15 / total;
    }

    function currentIndex(uint8 market) public view returns (int256) {
        Book storage b = books[market];
        return b.index + fundingRate(market) * int256(block.timestamp - b.updated) / int256(FUNDING_PERIOD);
    }

    function checkpoint(uint8 market) private returns (int256 index) {
        index = currentIndex(market);
        books[market].index = index;
        books[market].updated = uint64(block.timestamp);
    }

    function open(uint8 market, bool isLong, uint96 margin, uint8 leverage, uint256 limit, uint256 deadline) external {
        require(block.timestamp <= deadline && limit > 0, "Expired or invalid limit");
        require(margin >= MIN_MARGIN && leverage >= 1 && leverage <= 5, "Margin or leverage");
        require(positions[msg.sender][market].margin == 0, "Position already open");
        uint96 notional = margin * leverage;
        require(notional <= freeReserve(), "Insufficient vault liquidity");
        uint256 mark = markPrice(market);
        require(isLong ? mark <= limit : mark >= limit, "Price limit");
        int256 index = checkpoint(market);
        positions[msg.sender][market] = Position(margin, notional, uint96(mark), isLong, index);
        if (isLong) books[market].longs += notional;
        else books[market].shorts += notional;
        lockedMargin += margin;
        reservedProfit += notional;
        uint256 beforeBalance = collateral.balanceOf(address(this));
        require(collateral.transferFrom(msg.sender, address(this), margin), "Deposit failed");
        require(collateral.balanceOf(address(this)) == beforeBalance + margin, "Unsupported collateral");
        emit Opened(msg.sender, market, isLong, margin, notional, mark);
    }

    function preview(address trader, uint8 market) public view returns (
        uint256 mark, int256 pnl, int256 funding, uint256 payout, bool liquidatable
    ) {
        Position memory p = positions[trader][market];
        require(p.margin != 0, "No position");
        mark = markPrice(market);
        int256 size = int256(uint256(p.notional));
        if (!p.isLong) size = -size;
        pnl = size * (int256(mark) - int256(uint256(p.entry))) / int256(uint256(p.entry));
        funding = size * (currentIndex(market) - p.fundingEntry) / int256(UNIT);
        int256 equity = int256(uint256(p.margin)) + pnl - funding;
        uint256 ceiling = uint256(p.margin) + p.notional;
        payout = equity <= 0 ? 0 : uint256(equity);
        if (payout > ceiling) payout = ceiling;
        liquidatable = payout <= uint256(p.notional) * 5 / 100;
    }

    function close(uint8 market, uint256 minPayout, uint256 deadline) external {
        require(block.timestamp <= deadline, "Expired");
        settle(msg.sender, market, minPayout, false);
    }

    function liquidate(address trader, uint8 market) external {
        settle(trader, market, 0, true);
    }

    function settle(address trader, uint8 market, uint256 minPayout, bool liquidation) private {
        (uint256 mark,,, uint256 payout, bool eligible) = preview(trader, market);
        require(!liquidation || eligible, "Healthy position");
        require(payout >= minPayout, "Payout limit");
        Position memory p = positions[trader][market];
        checkpoint(market);
        delete positions[trader][market];
        if (p.isLong) books[market].longs -= p.notional;
        else books[market].shorts -= p.notional;
        lockedMargin -= p.margin;
        reservedProfit -= p.notional;
        // The reserve pays the liquidation reward even when trader equity is zero.
        uint256 reward = liquidation ? uint256(p.margin) / 100 : 0;
        if (payout != 0) require(collateral.transfer(trader, payout), "Payout failed");
        if (reward != 0) require(collateral.transfer(msg.sender, reward), "Reward failed");
        emit Closed(trader, market, mark, payout, liquidation ? msg.sender : address(0), reward);
    }
}
