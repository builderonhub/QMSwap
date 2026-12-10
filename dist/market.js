import { ethers } from "./vendor/ethers.js";

const RPC_URL = "https://rpc.testnet.qms.finance";
const CHAIN_ID = 19480;
const ROUTER_ADDRESS = "0x93AFF45f28e5DF1b55f5AEFEfB807De843b12619";
const EXPLORER = "https://testnet.qmsscan.io";

const ROUTER_ABI = [
  "function getAmountsOut(uint256 amountIn,address[] path) view returns (uint256[] amounts)"
];

const QUOTES = {
  USDT: {
    address: "0x5D1386fC130143F92511bC2D18124D3E414ed429",
    decimals: 6
  },
  USDC: {
    address: "0xDd4D61DF875cc613E1372c78827a5F4C2741bf11",
    decimals: 6
  }
};

const ASSETS = [
  {
    symbol: "QMS",
    name: "QMS",
    address: "0x9AA510295aC664A3d5A3182a3eFe959DE2B12c34",
    decimals: 18,
    routeSymbol: "WQMS"
  },
  {
    symbol: "BTC",
    name: "Bitcoin",
    address: "0x5eBfE302200a5b22E182a5C0D10444Fe44b2A678",
    decimals: 8,
    routeSymbol: "WBTC"
  },
  {
    symbol: "ETH",
    name: "Ethereum",
    address: "0x43D7c8434A5290a32C8725224870ad6f85132a31",
    decimals: 18,
    routeSymbol: "WETH"
  },
  {
    symbol: "USDT",
    name: "Tether USD",
    address: QUOTES.USDT.address,
    decimals: 6,
    routeSymbol: "QWAP USDT"
  },
  {
    symbol: "USDC",
    name: "USD Coin",
    address: QUOTES.USDC.address,
    decimals: 6,
    routeSymbol: "QWAP USDC"
  }
];

const MID_TOKENS = [
  {
    symbol: "WQMS",
    address: "0x9AA510295aC664A3d5A3182a3eFe959DE2B12c34"
  },
  {
    symbol: "WETH",
    address: "0x43D7c8434A5290a32C8725224870ad6f85132a31"
  },
  {
    symbol: "WBTC",
    address: "0x5eBfE302200a5b22E182a5C0D10444Fe44b2A678"
  }
];

const rpc = new ethers.JsonRpcProvider(RPC_URL, CHAIN_ID);
const router = new ethers.Contract(ROUTER_ADDRESS, ROUTER_ABI, rpc);

const $ = (id) => document.getElementById(id);

let selectedQuote = "USDT";
let refreshing = false;
let refreshAgain = false;

function formatPrice(value) {
  if (!Number.isFinite(value)) return "Unavailable";

  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 8
  }).format(value);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

function setStatus(message, type = "") {
  const node = $("marketStatus");
  node.textContent = message;
  node.dataset.tone = type;
}

function buildPaths(tokenAddress, quoteAddress) {
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  const paths = [[tokenAddress, quoteAddress]];

  for (const mid of MID_TOKENS) {
    if (
      !same(mid.address, tokenAddress) &&
      !same(mid.address, quoteAddress)
    ) {
      paths.push([tokenAddress, mid.address, quoteAddress]);
    }
  }

  return paths;
}

async function getTokenPrice(asset, quote) {
  if (asset.address.toLowerCase() === quote.address.toLowerCase()) {
    return {
      price: 1,
      route: "1:1"
    };
  }

  const amountIn = 10n ** BigInt(asset.decimals);
  const paths = buildPaths(asset.address, quote.address);
  let lastError = null;

  for (const path of paths) {
    try {
      const amounts = await router.getAmountsOut(amountIn, path);
      const output = amounts[amounts.length - 1];

      if (output <= 0n) continue;

      return {
        price: Number(ethers.formatUnits(output, quote.decimals)),
        route: path.map((address) => {
          const assetMatch = ASSETS.find(
            (item) => item.address.toLowerCase() === address.toLowerCase()
          );
          const midMatch = MID_TOKENS.find(
            (item) => item.address.toLowerCase() === address.toLowerCase()
          );

          if (assetMatch) return assetMatch.routeSymbol;
          if (midMatch) return midMatch.symbol;

          if (address.toLowerCase() === quote.address.toLowerCase()) {
            return selectedQuote;
          }

          return "Token";
        }).join(" -> ")
      };
    } catch (error) {
      lastError = error;
    }
  }

  throw new Error(
    lastError?.shortMessage ||
    lastError?.reason ||
    "No active price route found."
  );
}

function renderRows(rows) {
  const quote = QUOTES[selectedQuote];

  $("priceHeader").textContent = `Price (${selectedQuote})`;

  $("tokenRows").innerHTML = rows.map((row) => {
    const price = row.price === null
      ? "Unavailable"
      : `${formatPrice(row.price)} ${selectedQuote}`;

    const status = row.error ? "No route" : "Live";
    const statusClass = row.error ? "state-warn" : "state-live";

    const contractLink =
      `${EXPLORER}/address/${row.asset.address}`;

    return `
      <tr>
        <td>
          <div class="asset-name">${escapeHtml(row.asset.symbol)}</div>
          <div class="asset-meta">${escapeHtml(row.asset.name)}</div>
        </td>
        <td class="price-cell">${price}</td>
        <td>${escapeHtml(row.route || "No active route")}</td>
        <td>
          <a href="${contractLink}" target="_blank"
             rel="noopener noreferrer">
            ${row.asset.address.slice(0, 6)}...${row.asset.address.slice(-4)}
          </a>
        </td>
        <td><span class="state ${statusClass}">${status}</span></td>
      </tr>
    `;
  }).join("");
}

async function refreshMarket() {
  if (refreshing) {
    refreshAgain = true;
    return;
  }

  refreshing = true;
  $("refreshBtn").disabled = true;

  const quoteSymbol = selectedQuote;
  const quote = QUOTES[quoteSymbol];

  setStatus("Reading live token prices from QWAP...", "");
  $("tokenRows").innerHTML =
    '<tr><td colspan="5" class="empty">Loading token prices...</td></tr>';

  try {
    const [network, blockNumber] = await Promise.all([
      rpc.getNetwork(),
      rpc.getBlockNumber()
    ]);

    if (Number(network.chainId) !== CHAIN_ID) {
      throw new Error(`Unexpected chain ID: ${network.chainId}`);
    }

    const rows = await Promise.all(ASSETS.map(async (asset) => {
      try {
        const result = await getTokenPrice(asset, quote);

        return {
          asset,
          price: result.price,
          route: result.route,
          error: null
        };
      } catch (error) {
        return {
          asset,
          price: null,
          route: null,
          error: error?.shortMessage || error?.message || "Quote unavailable"
        };
      }
    }));

    if (quoteSymbol !== selectedQuote) {
      refreshAgain = true;
      return;
    }

    renderRows(rows);

    const liveCount = rows.filter((row) => row.price !== null).length;
    const updated = new Date().toLocaleString("en-GB", {
      hour12: false
    });

    $("updatedAt").textContent = `Updated ${updated}`;

    if (liveCount === ASSETS.length) {
      setStatus(
        `${liveCount} token prices loaded. QMS Testnet block ${blockNumber}.`,
        "success"
      );
    } else {
      setStatus(
        `${liveCount}/${ASSETS.length} token prices loaded. Some tokens have no active route.`,
        "warn"
      );
    }
  } catch (error) {
    const message =
      error?.shortMessage ||
      error?.reason ||
      error?.message ||
      "Unknown RPC error";

    setStatus(`Market refresh failed: ${message}`, "error");
    $("tokenRows").innerHTML =
      '<tr><td colspan="5" class="empty">Unable to load token prices.</td></tr>';
  } finally {
    refreshing = false;
    $("refreshBtn").disabled = false;

    if (refreshAgain) {
      refreshAgain = false;
      refreshMarket();
    }
  }
}

function selectQuote(symbol) {
  if (!QUOTES[symbol] || selectedQuote === symbol) return;

  selectedQuote = symbol;

  document.querySelectorAll("[data-quote]").forEach((button) => {
    const active = button.dataset.quote === symbol;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", active ? "true" : "false");
  });

  refreshMarket();
}

document.querySelectorAll("[data-quote]").forEach((button) => {
  button.addEventListener("click", () => {
    selectQuote(button.dataset.quote);
  });
});

$("refreshBtn").addEventListener("click", refreshMarket);

refreshMarket();
setInterval(refreshMarket, 60000);