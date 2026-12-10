// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

interface ICollateral {
    function decimals() external view returns (uint8);
    function balanceOf(address) external view returns (uint256);
    function transfer(address, uint256) external returns (bool);
    function transferFrom(address, address, uint256) external returns (bool);
}
interface IPerpOracle {
    function snapshot(uint8) external view returns (uint256, uint256, int256);
}

/// Each fill creates an isolated bilateral position. Only free USDC is withdrawable.
contract PerpClearing {
    uint256 public constant UNIT = 1e6;
    uint256 public constant MAX_LEVERAGE = 100;
    uint256 public constant MAINTENANCE_BPS = 50;
    uint256 public constant MAX_ENTRY_DEVIATION_BPS = 50;
    ICollateral public immutable collateral;
    IPerpOracle public immutable oracle;
    address public immutable matcher;
    struct Order {
        address trader;
        uint8 market;
        bool isBuy;
        uint256 price;
        uint256 size;
        uint8 leverage;
        uint256 expiry;
        uint256 salt;
    }
    bytes32 private constant ORDER_TYPE = keccak256("Order(address trader,uint8 market,bool isBuy,uint256 price,uint256 size,uint8 leverage,uint256 expiry,uint256 salt)");
    bytes32 private constant DOMAIN_TYPE = keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    uint256 private constant HALF_N = 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0;
    mapping(bytes32 => uint256) public filled;
    mapping(address => mapping(bytes32 => bool)) public cancelled;
    mapping(address => uint256) public available;
    struct Position {
        address buyer;
        address seller;
        uint8 market;
        uint256 size;
        uint256 entry;
        uint256 buyMargin;
        uint256 sellMargin;
        int256 entryFunding;
        bool closed;
    }
    uint256 public positionCount;
    mapping(uint256 => Position) public positions;
    mapping(address => uint256[]) private positionIds;
    bool private transferring;
    event BalanceChanged(address indexed trader, uint256 available);
    event Cancelled(address indexed trader, bytes32 indexed digest);
    event Matched(uint256 indexed id, bytes32 indexed maker, bytes32 indexed taker, uint256 price, uint256 size);
    event Settled(uint256 indexed id, uint256 mark, uint256 buyerPayout, uint256 sellerPayout, bool liquidation);

    constructor(address token_, address oracle_, address matcher_) {
        collateral = ICollateral(token_);
        require(collateral.decimals() == 6 && oracle_.code.length > 0 && matcher_ != address(0), "configuration");
        oracle = IPerpOracle(oracle_);
        matcher = matcher_;
    }

    modifier transferLock() {
        require(!transferring, "busy");
        transferring = true;
        _;
        transferring = false;
    }

    function deposit(uint256 amount) external transferLock {
        uint256 beforeBalance = collateral.balanceOf(address(this));
        require(amount > 0 && collateral.transferFrom(msg.sender, address(this), amount), "deposit");
        require(collateral.balanceOf(address(this)) == beforeBalance + amount, "amount received");
        available[msg.sender] += amount;
        emit BalanceChanged(msg.sender, available[msg.sender]);
    }

    function withdraw(uint256 amount) external transferLock {
        require(amount > 0 && amount <= available[msg.sender], "available");
        available[msg.sender] -= amount;
        require(collateral.transfer(msg.sender, amount), "withdraw");
        emit BalanceChanged(msg.sender, available[msg.sender]);
    }

    function digest(Order calldata o) public view returns (bytes32) {
        bytes32 domain = keccak256(abi.encode(DOMAIN_TYPE, keccak256("QMS PerpDEX"), keccak256("1"), block.chainid, address(this)));
        return keccak256(abi.encodePacked(hex"1901", domain, keccak256(abi.encode(ORDER_TYPE, o))));
    }

    function cancel(bytes32 hash) external {
        cancelled[msg.sender][hash] = true;
        emit Cancelled(msg.sender, hash);
    }

    function checkOrder(Order calldata o, bytes calldata sig) public view returns (bytes32 hash, uint256 remaining) {
        require(o.market < 2 && o.trader != address(0) && o.leverage > 0 && o.leverage <= MAX_LEVERAGE, "order");
        require(o.price > 0 && o.price <= 1e14 && o.size > 0 && o.size <= 1e13 && o.expiry > block.timestamp, "terms");
        hash = digest(o);
        require(!cancelled[o.trader][hash] && sig.length == 65, "cancelled or signature");
        bytes32 r = bytes32(sig[:32]);
        bytes32 s = bytes32(sig[32:64]);
        uint8 v = uint8(sig[64]);
        require(uint256(s) <= HALF_N && (v == 27 || v == 28) && ecrecover(hash, v, r, s) == o.trader, "signature");
        remaining = o.size - filled[hash];
    }

    function collateralValue(uint256 qty, uint256 price, uint256 fx) public pure returns (uint256) {
        return qty * price * fx / (UNIT * UNIT);
    }

    function matchOrders(Order calldata maker, bytes calldata ms, Order calldata taker, bytes calldata ts,
        uint256 qty, uint256 makerBefore, uint256 takerBefore) external {
        require(msg.sender == matcher && maker.trader != taker.trader, "matcher or self");
        require(maker.market == taker.market && maker.isBuy != taker.isBuy, "sides");
        require(maker.isBuy ? maker.price >= taker.price : maker.price <= taker.price, "not crossed");
        (bytes32 mh, uint256 mr) = checkOrder(maker, ms);
        (bytes32 th, uint256 tr) = checkOrder(taker, ts);
        require(filled[mh] == makerBefore && filled[th] == takerBefore, "fill changed");
        require(qty > 0 && qty <= mr && qty <= tr, "size");
        (uint256 mark, uint256 fx, int256 funding) = oracle.snapshot(maker.market);
        uint256 diff = mark > maker.price ? mark - maker.price : maker.price - mark;
        require(diff * 10000 <= mark * MAX_ENTRY_DEVIATION_BPS, "entry band");
        uint256 value = collateralValue(qty, maker.price, fx);
        require(value >= UNIT, "min fill 1 USDC");
        uint256 mm = (value + maker.leverage - 1) / maker.leverage;
        uint256 tm = (value + taker.leverage - 1) / taker.leverage;
        require(available[maker.trader] >= mm && available[taker.trader] >= tm, "margin");
        available[maker.trader] -= mm;
        available[taker.trader] -= tm;
        filled[mh] += qty;
        filled[th] += qty;
        uint256 id = ++positionCount;
        Position storage p = positions[id];
        p.buyer = maker.isBuy ? maker.trader : taker.trader;
        p.seller = maker.isBuy ? taker.trader : maker.trader;
        p.buyMargin = maker.isBuy ? mm : tm;
        p.sellMargin = maker.isBuy ? tm : mm;
        p.entry = maker.price;
        p.size = qty;
        p.market = maker.market;
        p.entryFunding = funding;
        (,, bool unsafe) = payouts(p, mark, fx, funding);
        require(!unsafe, "entry maintenance");
        positionIds[p.buyer].push(id);
        positionIds[p.seller].push(id);
        emit Matched(id, mh, th, maker.price, qty);
    }

    function accountPositionCount(address trader) external view returns (uint256) { return positionIds[trader].length; }
    function accountPositionAt(address trader, uint256 index) external view returns (uint256) { return positionIds[trader][index]; }

    function payouts(Position storage p, uint256 mark, uint256 fx, int256 funding) private view returns (uint256 buy, uint256 sell, bool unsafe) {
        int256 delta = int256(mark) - int256(p.entry) - (funding - p.entryFunding);
        int256 pnl = delta * int256(p.size) * int256(fx) / int256(UNIT * UNIT);
        int256 buyEquity = int256(p.buyMargin) + pnl;
        int256 sellEquity = int256(p.sellMargin) - pnl;
        int256 maintenance = int256((collateralValue(p.size, mark, fx) * MAINTENANCE_BPS + 9999) / 10000);
        unsafe = buyEquity <= maintenance || sellEquity <= maintenance;
        uint256 escrow = p.buyMargin + p.sellMargin;
        buy = buyEquity <= 0 ? 0 : (sellEquity <= 0 ? escrow : uint256(buyEquity));
        sell = escrow - buy;
    }

    function preview(uint256 id) public view returns (uint256 mark, uint256 buy, uint256 sell, bool unsafe) {
        Position storage p = positions[id];
        require(p.buyer != address(0) && !p.closed, "position");
        uint256 fx;
        int256 funding;
        (mark, fx, funding) = oracle.snapshot(p.market);
        (buy, sell, unsafe) = payouts(p, mark, fx, funding);
    }

    function settle(uint256 id) external {
        Position storage p = positions[id];
        (uint256 mark, uint256 buy, uint256 sell, bool unsafe) = preview(id);
        require(unsafe || msg.sender == p.buyer || msg.sender == p.seller, "healthy");
        p.closed = true;
        available[p.buyer] += buy;
        available[p.seller] += sell;
        emit Settled(id, mark, buy, sell, unsafe);
    }
}
