import fs from "node:fs";

const file = "./frontend/src-v3.js";
let source = fs.readFileSync(file, "utf8");

const startMarker = "async function findBestSwapRoute(fromKey,toKey,amountIn) {";
const endMarker = "async function updateSwapQuote() {";

const start = source.indexOf(startMarker);
const end = source.indexOf(endMarker, start + startMarker.length);

if (start < 0 || end < 0 || end <= start) {
  throw new Error("Cannot locate Smart Route function boundaries.");
}

const routeCode = `
async function inspectVenueRoute(factoryAddress, path, amountIn, amountOut) {
  const factory = new ethers.Contract(
    factoryAddress,
    ["function getPair(address,address) view returns(address)"],
    rpc
  );

  const pairAbi = [
    "function token0() view returns(address)",
    "function token1() view returns(address)",
    "function getReserves() view returns(uint256,uint256)"
  ];

  let spotAmountOut = BigInt(amountIn);
  const pairAddresses = [];

  for (let i = 0; i < path.length - 1; i++) {
    const tokenIn = path[i];
    const tokenOut = path[i + 1];

    const pairAddress = await factory.getPair(tokenIn, tokenOut);

    if (!pairAddress ||
        pairAddress.toLowerCase() === ethers.ZeroAddress.toLowerCase()) {
      throw new Error("Route pair not found.");
    }

    const pair = new ethers.Contract(pairAddress, pairAbi, rpc);

    const [token0, token1, reserves] = await Promise.all([
      pair.token0(),
      pair.token1(),
      pair.getReserves()
    ]);

    const inAddress = tokenIn.toLowerCase();
    const outAddress = tokenOut.toLowerCase();

    let reserveIn;
    let reserveOut;

    if (
      inAddress === token0.toLowerCase() &&
      outAddress === token1.toLowerCase()
    ) {
      reserveIn = BigInt(reserves[0]);
      reserveOut = BigInt(reserves[1]);
    } else if (
      inAddress === token1.toLowerCase() &&
      outAddress === token0.toLowerCase()
    ) {
      reserveIn = BigInt(reserves[1]);
      reserveOut = BigInt(reserves[0]);
    } else {
      throw new Error("Pair token mismatch.");
    }

    if (reserveIn <= 0n || reserveOut <= 0n) {
      throw new Error("Pool reserves are empty.");
    }

    spotAmountOut = spotAmountOut * reserveOut / reserveIn;

    if (spotAmountOut <= 0n) {
      throw new Error("Invalid spot output.");
    }

    pairAddresses.push(pairAddress);
  }

  const actualOut = BigInt(amountOut);
  const shortfallBps = spotAmountOut > actualOut
    ? (spotAmountOut - actualOut) * 10000n / spotAmountOut
    : 0n;

  return {
    pairAddresses,
    executionShortfallBps: shortfallBps,
    depthVerified: true
  };
}

async function makeRouteCandidate(
  venue,
  routerAddress,
  factoryAddress,
  path,
  amountIn,
  amountOut
) {
  const metrics = await inspectVenueRoute(
    factoryAddress,
    path,
    amountIn,
    amountOut
  );

  return {
    venue,
    routerAddress,
    factoryAddress,
    path,
    amountOut: BigInt(amountOut),
    pairAddresses: metrics.pairAddresses,
    executionShortfallBps: metrics.executionShortfallBps,
    depthVerified: metrics.depthVerified
  };
}

async function findBestSwapRoute(fromKey,toKey,amountIn) {
  if (
    (fromKey === "QMS" && toKey === "QWAP_WQMS") ||
    (fromKey === "QWAP_WQMS" && toKey === "QMS")
  ) {
    return {
      venue: "QWAP-WRAP",
      routerAddress: QWAP_WRAPPED_NATIVE_ADDRESS,
      path: null,
      amountOut: amountIn,
      pairAddresses: [],
      executionShortfallBps: null,
      depthVerified: true
    };
  }

  const candidates = [];

  const isLocalPair =
    !isQwapAssetKey(fromKey) &&
    !isQwapAssetKey(toKey) &&
    CFG?.tokens?.[fromKey] &&
    CFG?.tokens?.[toKey];

  if (isLocalPair) {
    try {
      const fromAddress = asset(fromKey).address;
      const toAddress = asset(toKey).address;

      const amountOut = BigInt(await routerRead.quoteOut(
        fromAddress,
        toAddress,
        amountIn
      ));

      if (amountOut > 0n) {
        candidates.push(await makeRouteCandidate(
          "QMSwap",
          CFG.router,
          CFG.factory,
          [fromAddress, toAddress],
          amountIn,
          amountOut
        ));
      }
    } catch (error) {
      console.debug("QMSwap route unavailable:", error);
    }
  }

  const compatibleWithQwap =
    (fromKey === "QMS" || isQwapAssetKey(fromKey)) &&
    (toKey === "QMS" || isQwapAssetKey(toKey));

  if (compatibleWithQwap) {
    const fromAddress = qwapRouteAddress(fromKey);
    const toAddress = qwapRouteAddress(toKey);
    const wrapped = QWAP_WRAPPED_NATIVE_ADDRESS.toLowerCase();

    if (
      fromAddress &&
      toAddress &&
      fromAddress.toLowerCase() !== toAddress.toLowerCase()
    ) {
      const paths = [[fromAddress, toAddress]];

      if (
        fromAddress.toLowerCase() !== wrapped &&
        toAddress.toLowerCase() !== wrapped
      ) {
        paths.push([
          fromAddress,
          QWAP_WRAPPED_NATIVE_ADDRESS,
          toAddress
        ]);
      }

      for (const path of paths) {
        try {
          const amounts = await qwapRouterRead.getAmountsOut(
            amountIn,
            path
          );

          const amountOut = BigInt(amounts[amounts.length - 1]);

          if (amountOut > 0n) {
            candidates.push(await makeRouteCandidate(
              "QWAP",
              QWAP_ROUTER_ADDRESS,
              QWAP_FACTORY_ADDRESS,
              path,
              amountIn,
              amountOut
            ));
          }
        } catch (error) {
          console.debug("QWAP route unavailable:", error);
        }
      }
    }
  }

  if (candidates.length === 0) {
    throw new Error("No verified route with available liquidity was found.");
  }

  candidates.sort((a, b) => {
    if (a.amountOut === b.amountOut) return 0;
    return a.amountOut > b.amountOut ? -1 : 1;
  });

  return candidates[0];
}`;

source = source.slice(0, start) + routeCode + "\n\n" + source.slice(end);

// Replace the quote display block without nested template strings.
const quoteStart = source.indexOf(endMarker);
const displayStart = source.indexOf(
  '    const hopInfo = route.path && route.path.length > 2',
  quoteStart
);
const displayEnd = source.indexOf('  } catch (err) {', displayStart);

if (displayStart < 0 || displayEnd < 0 || displayEnd <= displayStart) {
  throw new Error("Cannot locate quote display block.");
}

const displayCode = `
    const hopInfo = route.path && route.path.length > 2
      ? " via WQMS"
      : "";

    let impactInfo = "Execution impact unavailable";

    if (route.executionShortfallBps !== null &&
        route.executionShortfallBps !== undefined) {
      const bps = BigInt(route.executionShortfallBps);
      const percentage = (Number(bps) / 100).toFixed(2);

      let level = "LOW";
      if (bps >= 1000n) level = "VERY HIGH";
      else if (bps >= 500n) level = "HIGH";
      else if (bps >= 300n) level = "ELEVATED";

      impactInfo =
        "Execution shortfall vs spot (including fees): " +
        percentage + "% · " + level;
    } else if (route.venue === "QWAP-WRAP") {
      impactInfo = "1:1 wrapping; no AMM pool";
    }

    const poolInfo = (route.pairAddresses || [])
      .map(address => address.slice(0, 8) + "..." + address.slice(-6))
      .join(", ");

    $("poolInfo").textContent =
      "Route: " + route.venue + hopInfo + " · " + impactInfo +
      (poolInfo ? " · Pool: " + poolInfo : "");
`;

source =
  source.slice(0, displayStart) +
  displayCode +
  source.slice(displayEnd);

fs.writeFileSync(file, source, "utf8");
console.log("P1.3a source patch applied.");
