import { ethers } from "ethers";

const rpc = new ethers.JsonRpcProvider(
  "https://rpc.testnet.qms.finance",
  19480
);

const factory = new ethers.Contract(
  "0x93AFD9aC50822F82c7C4f2Ec8Ec2463b086Fb878",
  [
    "function allPairsLength() view returns(uint256)",
    "function allPairs(uint256) view returns(address)"
  ],
  rpc
);

const pairAbi = [
  "function token0() view returns(address)",
  "function token1() view returns(address)",
  "function getReserves() view returns(uint112,uint112,uint32)"
];

const tokenAbi = [
  "function name() view returns(string)",
  "function symbol() view returns(string)",
  "function decimals() view returns(uint8)"
];

const total = Number(await factory.allPairsLength());
const start = Math.max(0, total - 150);
const cache = new Map();
const pairs = [];

async function tokenInfo(address) {
  const key = address.toLowerCase();

  if (!cache.has(key)) {
    cache.set(key, (async () => {
      const token = new ethers.Contract(address, tokenAbi, rpc);
      const safe = async (fn, fallback) => {
        try { return await fn(); } catch { return fallback; }
      };

      const [name, symbol, decimals] = await Promise.all([
        safe(() => token.name(), "?"),
        safe(() => token.symbol(), "?"),
        safe(() => token.decimals(), 0)
      ]);

      return {
        address: ethers.getAddress(address),
        name,
        symbol,
        decimals: Number(decimals)
      };
    })());
  }

  return cache.get(key);
}

console.log(`Factory pairs: ${total}`);
console.log(`Scanning newest indices: ${start} to ${total - 1}`);

for (let end = total - 1; end >= start; end -= 5) {
  const indexes = Array.from(
    { length: Math.min(5, end - start + 1) },
    (_, i) => end - i
  );

  const batch = await Promise.all(indexes.map(async index => {
    const pairAddress = await factory.allPairs(index);
    const pair = new ethers.Contract(pairAddress, pairAbi, rpc);

    const [token0, token1, reserves] = await Promise.all([
      pair.token0(),
      pair.token1(),
      pair.getReserves()
    ]);

    const [a, b] = await Promise.all([
      tokenInfo(token0),
      tokenInfo(token1)
    ]);

    return {
      index,
      pair: pairAddress,
      token0Address: a.address,
      token1Address: b.address,
      token0Symbol: a.symbol,
      token1Symbol: b.symbol,
      reserve0: reserves[0].toString(),
      reserve1: reserves[1].toString()
    };
  }));

  pairs.push(...batch);
  console.log(`Scanned through index ${indexes[indexes.length - 1]}`);
}

const targets = new Set([
  "USDC", "USDT", "BTC", "ETH", "WBTC", "WETH", "WQMS"
]);

const tokens = await Promise.all([...cache.values()]);
const selectedTokens = tokens.filter(
  t => targets.has(t.symbol.toUpperCase())
);

const selectedAddresses = new Set(
  selectedTokens.map(t => t.address.toLowerCase())
);

const relevantPairs = pairs.filter(p =>
  selectedAddresses.has(p.token0Address.toLowerCase()) ||
  selectedAddresses.has(p.token1Address.toLowerCase())
);

console.log("\n=== MATCHING TOKEN CONTRACTS ===");
console.table(selectedTokens);

console.log("\n=== POOLS CONNECTED TO MATCHING TOKENS ===");
console.table(relevantPairs);

console.log("\n=== FULL DATA ===");
console.log(JSON.stringify({
  factoryPairs: total,
  scannedFrom: start,
  scannedTo: total - 1,
  tokens: selectedTokens,
  pools: relevantPairs
}, null, 2));
