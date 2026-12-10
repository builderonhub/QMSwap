// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IQwapOraclePair {
    function token0() external view returns (address);
    function token1() external view returns (address);
    function getReserves() external view returns (uint112, uint112, uint32);
    function price0CumulativeLast() external view returns (uint256);
    function price1CumulativeLast() external view returns (uint256);
}
interface IQwapOracleFactory {
    function getPair(address, address) external view returns (address);
}
interface IOracleToken { function decimals() external view returns (uint8); }

/// Two direct token/USDT QWAP pairs. Outputs six-decimal USDT per whole base token.
contract QMSPerpsOracle {
    uint256 public constant MIN_WINDOW = 15 minutes;
    uint256 public constant MAX_WINDOW = 60 minutes;
    struct Feed {
        IQwapOraclePair pair;
        bool baseIsToken0;
        uint256 baseUnit;
        uint256 cumulative;
        uint256 observed;
        uint256 mark;
        uint256 published;
    }
    mapping(uint8 => Feed) public feeds;
    event Observed(uint8 indexed market, uint256 mark, uint256 timestamp);

    constructor(address factory, address usdt, address btc, address eth) {
        require(IOracleToken(usdt).decimals() == 6, "USDT decimals");
        configure(0, factory, usdt, btc);
        configure(1, factory, usdt, eth);
    }

    function configure(uint8 market, address factory, address quote, address base) private {
        IQwapOraclePair pair = IQwapOraclePair(IQwapOracleFactory(factory).getPair(base, quote));
        require(address(pair).code.length > 0, "Pair missing");
        address t0 = pair.token0();
        address t1 = pair.token1();
        require((t0 == base && t1 == quote) || (t0 == quote && t1 == base), "Pair mismatch");
        Feed storage f = feeds[market];
        f.pair = pair;
        f.baseIsToken0 = t0 == base;
        uint8 decimals = IOracleToken(base).decimals();
        require(decimals <= 18, "Base decimals");
        f.baseUnit = 10 ** uint256(decimals);
        f.cumulative = currentCumulative(f);
        f.observed = block.timestamp;
    }

    function currentCumulative(Feed storage f) private view returns (uint256 value) {
        (uint112 r0, uint112 r1, uint32 last) = f.pair.getReserves();
        require(r0 > 0 && r1 > 0, "Empty pool");
        value = f.baseIsToken0 ? f.pair.price0CumulativeLast() : f.pair.price1CumulativeLast();
        uint256 ratio = f.baseIsToken0 ? (uint256(r1) << 112) / r0 : (uint256(r0) << 112) / r1;
        // V2 timestamps and cumulative counters are modular by design.
        unchecked { value += ratio * (uint32(block.timestamp) - last); }
    }

    function update(uint8 market) external {
        require(market < 2, "Unknown market");
        Feed storage f = feeds[market];
        uint256 elapsed = block.timestamp - f.observed;
        require(elapsed >= MIN_WINDOW, "Observation too early");
        uint256 value = currentCumulative(f);
        if (elapsed <= MAX_WINDOW) {
            uint256 delta;
            unchecked { delta = value - f.cumulative; }
            f.mark = (delta / elapsed) * f.baseUnit / (1 << 112);
            f.published = block.timestamp;
        } else {
            f.mark = 0;
            f.published = 0;
        }
        f.observed = block.timestamp;
        f.cumulative = value;
        emit Observed(market, f.mark, f.published);
    }

    function price(uint8 market) external view returns (uint256, uint256) {
        return (feeds[market].mark, feeds[market].published);
    }
}
