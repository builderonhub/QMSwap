export const MARKETS = ["BTC-USDT", "ETH-USDT"];
export const TYPES = { Order: [
  { name: "trader", type: "address" }, { name: "market", type: "uint8" },
  { name: "isBuy", type: "bool" }, { name: "price", type: "uint256" },
  { name: "size", type: "uint256" }, { name: "leverage", type: "uint8" },
  { name: "expiry", type: "uint256" }, { name: "salt", type: "uint256" }
] };

export const domain = (chainId, verifyingContract) => ({
  name: "QMS PerpDEX", version: "1", chainId, verifyingContract
});
const tuple = "(" + TYPES.Order.map(f => f.type + " " + f.name).join(",") + ")";
export const CLEARING_ABI = [
  "function collateral() view returns(address)", "function matcher() view returns(address)", "function oracle() view returns(address)",
  "function available(address) view returns(uint256)", "function deposit(uint256)", "function withdraw(uint256)",
  "function filled(bytes32) view returns(uint256)", "function cancelled(address,bytes32) view returns(bool)",
  "function cancel(bytes32)", "function settle(uint256)",
  "function positionCount() view returns(uint256)",
  "function positions(uint256) view returns(address buyer,address seller,uint8 market,uint256 size,uint256 entry,uint256 buyMargin,uint256 sellMargin,int256 entryFunding,bool closed)",
  "function accountPositionCount(address) view returns(uint256)", "function accountPositionAt(address,uint256) view returns(uint256)",
  "function preview(uint256) view returns(uint256 mark,uint256 buy,uint256 sell,bool unsafe)",
  "function checkOrder(" + tuple + ", bytes) view returns(bytes32,uint256)",
  "function matchOrders(" + tuple + ",bytes," + tuple + ",bytes,uint256,uint256,uint256)"
];
export const TOKEN_ABI = [
  "function balanceOf(address) view returns(uint256)", "function allowance(address,address) view returns(uint256)",
  "function approve(address,uint256) returns(bool)", "function decimals() view returns(uint8)"
];
export const ORACLE_ABI = [
  "function snapshot(uint8) view returns(uint256 mark,uint256 fx,int256 funding)",
  "function feeds(uint8) view returns(uint256 mark,uint256 index,uint256 fx,uint256 published,uint256 observed,int256 cumulative)",
  "function MAX_AGE() view returns(uint256)"
];
