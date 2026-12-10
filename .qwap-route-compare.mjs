import { ethers } from "ethers";

const rpc = new ethers.JsonRpcProvider(
  "https://rpc.testnet.qms.finance",
  19480
);

const router = new ethers.Contract(
  "0x93AFF45f28e5DF1b55f5AEFEfB807De843b12619",
  ["function getAmountsOut(uint256,address[]) view returns(uint256[])"],
  rpc
);

const factory = new ethers.Contract(
  "0x93AFD9aC50822F82c7C4f2Ec8Ec2463b086Fb878",
  ["function getPair(address,address) view returns(address)"],
  rpc
);

const pairAbi = [
  "function token0() view returns(address)",
  "function token1() view returns(address)",
  "function getReserves() view returns(uint112,uint112,uint32)"
];

const tokens = {
  ETH: {
    address: "0x43D7c8434A5290a32C8725224870ad6f85132a31",
    decimals: 18
  },
  BTC: {
    address: "0x5eBfE302200a5b22E182a5C0D10444Fe44b2A678",
    decimals: 8
  },
  USDC: {
    address: "0xDd4D61DF875cc613E1372c78827a5F4C2741bf11",
    decimals: 6
  },
  USDT: {
    address: "0x5D1386fC130143F92511bC2D18124D3E414ed429",
    decimals: 6
  },
  WQMS: {
    address: "0x9AA510295aC664A3d5A3182a3eFe959DE2B12c34",
    decimals: 18
  }
};

const from = "ETH";
const to = "USDT";
const amount = "0.001";

const amountIn = ethers.parseUnits(amount, tokens[from].decimals);

const intermediates = ["WQMS", "USDC", "BTC"];
const paths = [[from, to], ...intermediates.map(key => [from, key, to])];

const results = [];

for (const path of paths) {
  try {
    let spotOut = amountIn;
    const pools = [];

    for (let i = 0; i < path.length - 1; i++) {
      const tokenIn = tokens[path[i]];
      const tokenOut = tokens[path[i + 1]];

      const pairAddress = await factory.getPair(
        tokenIn.address,
        tokenOut.address
      );

      if (pairAddress === ethers.ZeroAddress) {
        throw new Error("Pair not found");
      }

      const pair = new ethers.Contract(pairAddress, pairAbi, rpc);

      const [token0, token1, reserves] = await Promise.all([
        pair.token0(),
        pair.token1(),
        pair.getReserves()
      ]);

      let reserveIn;
      let reserveOut;

      if (token0.toLowerCase() === tokenIn.address.toLowerCase()) {
        reserveIn = BigInt(reserves[0]);
        reserveOut = BigInt(reserves[1]);
      } else if (token1.toLowerCase() === tokenIn.address.toLowerCase()) {
        reserveIn = BigInt(reserves[1]);
        reserveOut = BigInt(reserves[0]);
      } else {
        throw new Error("Pair token mismatch");
      }

      if (reserveIn === 0n || reserveOut === 0n) {
        throw new Error("Zero reserves");
      }

      spotOut = spotOut * reserveOut / reserveIn;
      pools.push(pairAddress);
    }

    const amounts = await router.getAmountsOut(
      amountIn,
      path.map(key => tokens[key].address)
    );

    const actualOut = BigInt(amounts[amounts.length - 1]);

    const shortfallBps = spotOut > actualOut
      ? (spotOut - actualOut) * 10000n / spotOut
      : 0n;

    results.push({
      route: path.join(" -> "),
      amountOut: actualOut,
      formattedOut: ethers.formatUnits(actualOut, tokens[to].decimals),
      shortfall: (Number(shortfallBps) / 100).toFixed(2) + "%",
      pools: pools.join(", ")
    });
  } catch (error) {
    console.log("Unavailable:", path.join(" -> "), error.shortMessage || error.message);
  }
}

results.sort((a, b) =>
  a.amountOut > b.amountOut ? -1 :
  a.amountOut < b.amountOut ? 1 : 0
);

console.log("\n=== ROUTE COMPARISON ===");
console.table(results.map(({ amountOut, ...item }) => item));

if (results.length) {
  console.log("\n=== BEST ROUTE ===");
  console.log({
    route: results[0].route,
    amountOut: results[0].formattedOut,
    executionShortfall: results[0].shortfall,
    pools: results[0].pools
  });
}

console.log("\nTransactions sent: 0");