// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// Testnet publisher adapter. All inputs use six decimals. FX is USDC per USDT.
contract PerpOracle {
    address public immutable publisher;
    uint256 public constant MAX_AGE = 120 seconds;
    uint256 public constant FUNDING_INTERVAL = 8 hours;
    struct Feed {
        uint256 mark;
        uint256 index;
        uint256 fx;
        uint256 published;
        uint256 observed;
        int256 cumulative;
    }
    mapping(uint8 => Feed) public feeds;
    event Published(uint8 indexed market, uint256 mark, uint256 index, uint256 fx, uint256 observed);

    constructor(address publisher_) {
        require(publisher_ != address(0), "publisher");
        publisher = publisher_;
    }

    function accrued(Feed memory f, uint256 until) private pure returns (int256) {
        if (f.observed == 0) return 0;
        uint256 end = until < f.observed + MAX_AGE ? until : f.observed + MAX_AGE;
        uint256 elapsed = end - f.published;
        int256 premium = int256(f.mark) - int256(f.index);
        int256 cap = int256(f.index / 1000);
        if (premium > cap) premium = cap;
        if (premium < -cap) premium = -cap;
        return f.cumulative + premium * int256(elapsed) / int256(FUNDING_INTERVAL);
    }

    function publish(uint8 market, uint256 mark, uint256 index, uint256 fx, uint256 observed) external {
        require(msg.sender == publisher && market < 2, "feed");
        require(mark > 0 && mark <= 1e14 && index > 0 && index <= 1e14, "price");
        require(fx >= 5e5 && fx <= 2e6, "FX range");
        Feed memory previous = feeds[market];
        require(observed > previous.observed && observed <= block.timestamp && block.timestamp - observed <= MAX_AGE, "time");
        // Checkpoint the old rate at publication time. A delayed observation cannot
        // retroactively change funding that a position already paid or received.
        int256 cumulative = accrued(previous, block.timestamp);
        feeds[market] = Feed(mark, index, fx, block.timestamp, observed, cumulative);
        emit Published(market, mark, index, fx, observed);
    }

    function snapshot(uint8 market) external view returns (uint256 mark, uint256 fx, int256 funding) {
        Feed memory f = feeds[market];
        require(f.mark != 0 && block.timestamp - f.observed <= MAX_AGE, "stale oracle");
        return (f.mark, f.fx, accrued(f, block.timestamp));
    }
}
