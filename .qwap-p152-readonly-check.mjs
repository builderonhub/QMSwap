import { ethers } from "ethers";

const RPC_URL = "https://rpc.testnet.qms.finance";
const CHAIN_ID = 19480;

const ROUTER_ADDRESS = "0x93AFF45f28e5DF1b55f5AEFEfB807De843b12619";
const FACTORY_ADDRESS = "0x93AFD9aC50822F82c7C4f2Ec8Ec2463b086Fb878";
const WQMS_ADDRESS = "0x9AA510295aC664A3d5A3182a3eFe959DE2B12c34";

const tokens = {
  USDC: {
    address: "0xDd4D61DF875cc613E1372c78827a5F4C2741bf11",
    decimals: 6
  },
  USDT: {
    address: "0x5D1386fC130143F92511bC2D18124D3E414ed429",
    decimals: 6
  },
  ETH: {
    address: "0x43D7c8434A5290a32C8725224870ad6f85132a31",
    decimals: 18
  },
  BTC: {
    address: "0x5eBfE302200a5b22E182a5C0D10444Fe44b2A678",
    decimals: 8
  },
  WQMS: {
    address: WQMS_ADDRESS,
    decimals: 18
  }
};

const routerAbi = [
  "function factory() view returns(address)",
  "function WQMS() view returns(address)",
  "function getAmountsOut(uint256,address[]) view returns(uint256[])"
];

const factoryAbi = [
  "function getPair(address,address) view returns(address)"
];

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

const rpc = new ethers.JsonRpcProvider(RPC_URL, CHAIN_ID);
const router = new ethers.Contract(ROUTER_ADDRESS, routerAbi, rpc);
const factory = new ethers.Contract(FACTORY_ADDRESS, factoryAbi, rpc);

function sameAddress(a, b) {
  return a.toLowerCase() === b.toLowerCase();
}

async function main() {
  let failures = 0;

  const network = await rpc.getNetwork();

  console.log("\n=== NETWORK ===");
  console.log("Chain ID:", network.chainId.toString());

  if (network.chainId !== BigInt(CHAIN_ID)) {
    throw new Error("Connected to an unexpected chain.");
  }

  console.log("\n=== ROUTER CONFIGURATION ===");

  const [routerFactory, routerWQMS] = await Promise.all([
    router.factory(),
    router.WQMS()
  ]);

  const routerCode = await rpc.getCode(ROUTER_ADDRESS);
  const factoryCode = await rpc.getCode(FACTORY_ADDRESS);

  console.log("Router:", ROUTER_ADDRESS);
  console.log("Router contract deployed:", routerCode !== "0x");
  console.log("Router factory:", routerFactory);
  console.log("Expected factory:", FACTORY_ADDRESS);
  console.log("Factory matches:", sameAddress(routerFactory, FACTORY_ADDRESS));
  console.log("Router WQMS:", routerWQMS);
  console.log("Expected WQMS:", WQMS_ADDRESS);
  console.log("WQMS matches:", sameAddress(routerWQMS, WQMS_ADDRESS));
  console.log("Factory contract deployed:", factoryCode !== "0x");

  if (
    routerCode === "0x" ||
    factoryCode === "0x" ||
    !sameAddress(routerFactory, FACTORY_ADDRESS) ||
    !sameAddress(routerWQMS, WQMS_ADDRESS)
  ) {
    throw new Error("Router or Factory configuration verification failed.");
  }

  console.log("\n=== TOKEN METADATA ===");

  for (const [key, item] of Object.entries(tokens)) {
    const token = new ethers.Contract(item.address, tokenAbi, rpc);

    const [name, symbol, decimals, code] = await Promise.all([
      token.name(),
      token.symbol(),
      token.decimals(),
      rpc.getCode(item.address)
    ]);

    const valid =
      code !== "0x" &&
      Number(decimals) === item.decimals;

    console.log({
      key,
      address: item.address,
      name,
      onChainSymbol: symbol,
      decimals: Number(decimals),
      valid
    });

    if (!valid) failures++;
  }

  async function inspectPath(path) {
    const pairs = [];

    for (let i = 0; i < path.length - 1; i++) {
      const from = tokens[path[i]].address;
      const to = tokens[path[i + 1]].address;

      const pairAddress = await factory.getPair(from, to);

      if (sameAddress(pairAddress, ethers.ZeroAddress)) {
        throw new Error(`Pair not found: ${path[i]}/${path[i + 1]}`);
      }

      const pairCode = await rpc.getCode(pairAddress);

      if (pairCode === "0x") {
        throw new Error(`Pair has no contract code: ${pairAddress}`);
      }

      const pair = new ethers.Contract(pairAddress, pairAbi, rpc);

      const [token0, token1, reserves] = await Promise.all([
        pair.token0(),
        pair.token1(),
        pair.getReserves()
      ]);

      const reserve0 = BigInt(reserves[0]);
      const reserve1 = BigInt(reserves[1]);

      if (reserve0 === 0n || reserve1 === 0n) {
        throw new Error(`Pair has zero reserves: ${path[i]}/${path[i + 1]}`);
      }

      pairs.push({
        pair: pairAddress,
        token0,
        token1,
        reserve0: reserve0.toString(),
        reserve1: reserve1.toString()
      });
    }

    return pairs;
  }

  const tests = [
    { from: "USDT", to: "USDC", amount: "1" },
    { from: "USDC", to: "USDT", amount: "1" },
    { from: "ETH", to: "BTC", amount: "0.001" },
    { from: "BTC", to: "ETH", amount: "0.00001" },
    { from: "ETH", to: "USDT", amount: "0.001" },
    { from: "USDT", to: "WQMS", amount: "1" },
    { from: "WQMS", to: "USDT", amount: "1" },
    { from: "USDC", to: "WQMS", amount: "1" },
    { from: "WQMS", to: "USDC", amount: "1" },
    { from: "BTC", to: "WQMS", amount: "0.00001" },
    { from: "ETH", to: "WQMS", amount: "0.001" }
  ];

  console.log("\n=== QWAP POOL AND QUOTE CHECKS ===");

  for (const test of tests) {
    const path = [test.from, test.to];

    try {
      const pairs = await inspectPath(path);

      const amountIn = ethers.parseUnits(
        test.amount,
        tokens[test.from].decimals
      );

      const amounts = await router.getAmountsOut(
        amountIn,
        path.map(key => tokens[key].address)
      );

      const amountOut = ethers.formatUnits(
        amounts[amounts.length - 1],
        tokens[test.to].decimals
      );

      console.log({
        route: `${test.from} -> ${test.to}`,
        amountIn: test.amount,
        amountOut,
        pool: pairs.map(p => p.pair).join(", "),
        status: "PASS"
      });
    } catch (error) {
      failures++;
      console.log({
        route: `${test.from} -> ${test.to}`,
        status: "FAIL",
        error: error.shortMessage || error.message
      });
    }
  }

  console.log("\n=== SUMMARY ===");
  console.log("Checks failed:", failures);
  console.log("Transactions sent: 0");

  if (failures > 0) {
    process.exitCode = 1;
  } else {
    console.log("QWAP read-only integration checks passed.");
  }
}

main().catch(error => {
  console.error("\nFATAL:", error.shortMessage || error.message);
  process.exitCode = 1;
});