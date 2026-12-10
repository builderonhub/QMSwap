import { BrowserProvider, JsonRpcSigner, Contract, JsonRpcProvider, Wallet, formatUnits, hexlify, parseUnits, randomBytes } from "ethers";
import { CLEARING_ABI, MARKETS, TOKEN_ABI, TYPES, domain } from "../shared/protocol.js";

const $ = id => document.getElementById(id);
const form = $("order").elements;
const market = () => Number($("market").value);
const format = n => Number(formatUnits(n, 6)).toLocaleString("en-US", {maximumFractionDigits:6});
const units = text => {
  if (!/^\d+([.,]\d{1,6})?$/.test(text)) throw Error("Enter a positive number with up to 6 decimal places.");
  const n = parseUnits(text.replace(",", "."),6);
  if (n <= 0n) throw Error("Amount must be greater than zero.");
  return n;
};
const api = async (path, data) => {
  const r = await fetch("/perpdex/api/" + path, data === undefined ? {} :
    { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(data) });
  const obj = await r.json();
  if (!r.ok) throw Error(obj.error || "API connection failed");
  return obj;
};
let cfg, provider, clearing, token, signer, address, book, offset = 0n;
let busy = false, reading = false, lastBlockTime = 0, lastBlockHash, previousOrders;
function say(text, error = false) {
  $("message").textContent = text;
  $("message").className = error ? "warn" : "";
}
function action(fn) {
  return async e => {
    e?.preventDefault();
    if (busy) return;
    busy = true;
    try { await fn(e); }
    catch (err) { say(err.reason || err.shortMessage || err.message, true); }
    finally { busy = false; refresh(); }
  };
}
function fillTable(id, rows, empty, count) {
  const tbody = $(id);
  tbody.replaceChildren();
  if (!rows.length) {
    const cell = tbody.insertRow().insertCell();
    cell.colSpan = count; cell.className = "empty"; cell.textContent = empty;
  }
  for (const values of rows) {
    const tr = tbody.insertRow();
    for (const v of values) {
      const cell = tr.insertCell();
      if (v instanceof Node) cell.append(v); else cell.textContent = v;
    }
  }
}
function button(text, click, cls = "") {
  const b = document.createElement("button");
  b.type = "button"; b.textContent = text; b.className = cls; b.onclick = click;
  return b;
}
function currentFeed() { return book?.markets?.[market()]; }
function isFresh(f) {
  if (!f) return false;
  const elapsed = Math.max(0, (Date.now() - lastBlockTime)/1000);
  const now = cfg.local ? book.timestamp + elapsed : Date.now()/1000;
  return f.fresh && !book.syncError && now - f.observed <= 120;
}
function estimate() {
  try {
    const f = currentFeed();
    if (!isFresh(f)) throw Error();
    const leverage = BigInt(form.leverage.value);
    const value = units(form.size.value) * units(form.price.value) * BigInt(f.fx) / 1000000000000n;
    $("estimate").textContent = "Estimated margin at limit price · " + format((value + leverage - 1n) / leverage) + " USDC";
  } catch { $("estimate").textContent = "Estimated margin · —"; }
}
function renderBook() {
  const f = currentFeed();
  $("mark").textContent = f?.mark > 0 ? format(f.mark) : "—";
  $("index").textContent = f?.index > 0 ? format(f.index) : "—";
  $("fx").textContent = f?.fx > 0 ? format(f.fx) : "—";
  $("fresh").textContent = book?.syncError ? "Sync error" : isFresh(f) ? "Valid" : "Fresh price unavailable";
  $("fresh").className = isFresh(f) ? "small ok" : "small warn";
  $("block").textContent = book?.block ? "Block " + book.block + (book.pending ? " · Settling" : "") : "";
  $("unit").textContent = "(" + MARKETS[market()].split("-")[0] + ")";
  const orders = book?.orders ?? [];
  estimate();
  // Preserve keyboard focus and clickable rows when polling unchanged orders.
  const revision = JSON.stringify([market(), address, orders]);
  if (revision === previousOrders) return;
  previousOrders = revision;
  const rows = orders.filter(o => o.market === market());
  const levels = [];
  for (const isBuy of [false,true]) {
    const grouped = new Map();
    for (const o of rows.filter(o => o.isBuy === isBuy)) grouped.set(o.price,(grouped.get(o.price) || 0n) + BigInt(o.remaining));
    const sorted = [...grouped].sort((a,b) => Number(BigInt(a[0])-BigInt(b[0])) * (isBuy ? -1 : 1)).slice(0,10);
    if (!isBuy) sorted.reverse();
    for (const [price,qty] of sorted) {
      const b = button(format(price), () => {
        form.price.value = formatUnits(price,6); form.side.value = isBuy ? "sell" : "buy"; estimate();
      }, "quote " + (isBuy ? "bid" : "ask"));
      levels.push([b,format(qty),isBuy ? "Buy" : "Sell"]);
    }
  }
  fillTable("book",levels,"No limit orders.",3);
  const mine = orders.filter(o => o.trader.toLowerCase() === address?.toLowerCase());
  fillTable("mine",mine.map(o => [MARKETS[o.market],o.isBuy?"Long":"Short",format(o.price),format(o.remaining),
    button("Cancel",action(async () => {
      await requireSigner(); await send(clearing.connect(signer).cancel(o.hash)); say("Remaining order canceled.");
    }))]),address ? "No open orders." : "Connect wallet to view orders.",5);
}
async function send(promise) {
  const tx = await promise; say("Confirming transaction " + tx.hash.slice(0,12) + "…");
  const receipt = await tx.wait();
  if (!receipt?.status) throw Error("Transaction failed.");
}
async function requireSigner() {
  if (!signer) throw Error("Connect your wallet first.");
  if ((await signer.provider.getNetwork()).chainId !== BigInt(cfg.chainId)) throw Error("Wrong wallet network.");
}
async function renderAccount() {
  const who = address, start = offset;
  const reset = !who;
  if (reset) {
    $("walletBalance").textContent = $("available").textContent = "—";
    $("older").hidden = $("newest").hidden = true;
    fillTable("positions",[],"Connect wallet to view positions.",7); return;
  }
  const [balance,free,count] = await Promise.all([token.balanceOf(who), clearing.available(who), clearing.accountPositionCount(who)]);
  const rows = [];
  for (let i = count - start; i > 0n && rows.length < 10; i--) {
    const id = await clearing.accountPositionAt(who,i-1n);
    const p = await clearing.positions(id);
    const buy = who.toLowerCase() === p.buyer.toLowerCase();
    const margin = buy ? p.buyMargin : p.sellMargin;
    let pnl = "—", status = "Closed";
    if (!p.closed) {
      try {
        const quote = await clearing.preview(id);
        pnl = format((buy ? quote.buy : quote.sell) - margin);
        status = button(quote.unsafe ? "Liquidation" : "Close",action(async () => {
          await requireSigner(); await send(clearing.connect(signer).settle(id)); say("Position settled #" + id);
        }));
      } catch { status = "Awaiting price sync"; }
    }
    rows.push([MARKETS[Number(p.market)],buy?"Long":"Short",format(p.size),format(p.entry),format(margin),pnl,status]);
  }
  if (who !== address || start !== offset) return;
  $("walletBalance").textContent = format(balance); $("available").textContent = format(free);
  $("older").hidden = count <= start + 10n; $("newest").hidden = !start;
  fillTable("positions",rows,"No positions.",7);
}
async function refresh() {
  if (reading || !cfg) return;
  reading = true;
  try {
    book = await api("book");
    if (lastBlockHash !== book.blockHash) { lastBlockTime = Date.now(); lastBlockHash = book.blockHash; }
    renderBook(); await renderAccount();
  } catch (e) {
    if (book) { book.syncError = true; renderBook(); }
    say("Unable to synchronize data · " + (e.shortMessage || e.message),true);
  } finally { reading = false; }
}
async function useSigner(s) {
  signer = s; address = await s.getAddress(); offset = 0n;
  $("account").textContent = address.slice(0,8) + "…" + address.slice(-6);
  $("connect").textContent = $("account").textContent; await refresh();
}
async function connect() {
  if (!window.ethereum) throw Error("An EVM wallet supporting EIP-712 is required.");
  const chainId = "0x" + cfg.chainId.toString(16);
  if (await window.ethereum.request({method:"eth_chainId"}) !== chainId) {
    try { await window.ethereum.request({method:"wallet_switchEthereumChain",params:[{chainId}]}); }
    catch(e) {
      if (e.code !== 4902) throw e;
      await window.ethereum.request({method:"wallet_addEthereumChain",params:[{chainId,
        chainName:cfg.local?"QMS PerpDEX Local":"QMS Testnet", rpcUrls:[new URL(cfg.rpc,location.href).href],
        nativeCurrency:{name:cfg.local?"Ether":"QMS",symbol:cfg.local?"ETH":"QMS",decimals:18}}]});
    }
  }
  const wallet = new BrowserProvider(window.ethereum);
  await wallet.send("eth_requestAccounts",[]);
  if ((await wallet.getNetwork()).chainId !== BigInt(cfg.chainId)) throw Error("Switch to the correct network in your wallet.");
  await useSigner(await wallet.getSigner()); say("Wallet connected.");
}
async function demo() {
  if (!cfg.local) return;
  const key = "perpdex-local-" + cfg.instance;
  const saved = sessionStorage.getItem(key);
  const wallet = saved ? new Wallet(saved,provider) : Wallet.createRandom().connect(provider);
  if (!saved) { await api("faucet",{address:wallet.address}); sessionStorage.setItem(key,wallet.privateKey); }
  await useSigner(wallet); say("Demo wallet ready. Deposit USDC to place orders.");
}
let walletSyncVersion = 0;

async function syncSharedWallet() {
    const version = ++walletSyncVersion;

    function resetWallet(label, accountLabel) {
        signer = undefined;
        address = undefined;
        offset = 0n;
        previousOrders = undefined;

        $("connect").textContent = label;
        $("account").textContent = accountLabel;

        $("walletBalance").textContent = "—";
        $("available").textContent = "—";

        if (book) renderBook();
        void refresh();
    }

    if (!window.ethereum || !cfg) {
        resetWallet("Connect Wallet", "Not connected");
        return;
    }

    try {
        // Read an existing wallet permission.
        // Never request new permission automatically.
        const [accounts, chain] = await Promise.all([
            window.ethereum.request({
                method: "eth_accounts"
            }),
            window.ethereum.request({
                method: "eth_chainId"
            })
        ]);

        if (version !== walletSyncVersion) return;

        if (!Array.isArray(accounts) || !accounts.length) {
            resetWallet(
                "Connect Wallet",
                "Not connected"
            );
            return;
        }

        const selected = accounts[0];

        const shortAddress =
            selected.slice(0, 6) +
            "..." +
            selected.slice(-4);

        // An authorized wallet is not necessarily on
        // the blockchain required by this backend.
        if (BigInt(chain) !== BigInt(cfg.chainId)) {
            resetWallet(
                cfg.local
                    ? "Switch to Local Test"
                    : "Switch to QMS Testnet",
                shortAddress + " · Wrong network"
            );
            return;
        }

        const wallet = new BrowserProvider(window.ethereum);

        // Reuse the already authorized account without
        // requesting another wallet connection.
        const currentSigner = new JsonRpcSigner(
            wallet,
            selected
        );

        if (version !== walletSyncVersion) return;

        if (address?.toLowerCase() !== selected.toLowerCase()) {
            offset = 0n;
            previousOrders = undefined;
        }

        signer = currentSigner;
        address = selected;

        $("connect").textContent = shortAddress;
        $("account").textContent = shortAddress;

        if (book) renderBook();

        await refresh();

    } catch (err) {
        if (version !== walletSyncVersion) return;

        console.warn(
            "QMSwap wallet session:",
            err.shortMessage || err.message
        );

        resetWallet(
            "Connect Wallet",
            "Wallet unavailable"
        );
    }
}

async function init() {
  cfg = await api("config");
  provider = new JsonRpcProvider(new URL(cfg.rpc,location.href).href, cfg.chainId, {cacheTimeout:-1});
  provider.pollingInterval = 750;
  if (BigInt(await provider.send("eth_chainId",[])) !== BigInt(cfg.chainId)) throw Error("RPC sai chain ID.");
  clearing = new Contract(cfg.clearing,CLEARING_ABI,provider); token = new Contract(cfg.collateral,TOKEN_ABI,provider);
  $("network").textContent = cfg.local ? "Local · Simulated price" : "QMS Testnet";
  $("demo").hidden = !cfg.local; $("demo").onclick = action(demo); $("connect").onclick = action(connect);
  if (window.ethereum?.on) {
    for (const event of [
        "accountsChanged",
        "chainChanged",
        "connect",
        "disconnect"
    ]) {
        window.ethereum.on(event, () => {
            void syncSharedWallet();
        });
    }
  }

  $("market").onchange = () => { form.price.value = ""; renderBook(); };
  $("older").onclick = () => { offset += 10n; refresh(); }; $("newest").onclick = () => { offset = 0n; refresh(); };
  $("order").oninput = estimate;
  $("cash").onsubmit = action(async e => {
    await requireSigner();
    const n = units($("cash").elements.amount.value);
    if (e.submitter?.value === "withdraw") { await send(clearing.connect(signer).withdraw(n)); say("USDC withdrawn to wallet."); }
    else {
      if (await token.allowance(address,cfg.clearing) < n) await send(token.connect(signer).approve(cfg.clearing,n));
      await send(clearing.connect(signer).deposit(n)); say("USDC deposited into margin account.");
    }
  });
  $("order").onsubmit = action(async () => {
    await requireSigner();
    if (!isFresh(currentFeed())) throw Error("A valid oracle price is required to open a position.");
    const chainTime = (await provider.getBlock("latest")).timestamp;
    const order = { trader:address,market:market(),isBuy:form.side.value==="buy",price:units(form.price.value).toString(),
      size:units(form.size.value).toString(),leverage:Number(form.leverage.value),expiry:String(chainTime + 3600),
      salt:BigInt(hexlify(randomBytes(16))).toString() };
    const signature = await signer.signTypedData(domain(cfg.chainId,cfg.clearing),TYPES,order);
    const result = await api("orders",{order,signature}); say("Order Book " + result.hash.slice(0,12) + "…");
  });
  say("");
  await syncSharedWallet();
  await refresh();
  setInterval(refresh,3000);
}
init().catch(e => say("PerpDEX connection failed · " + (e.shortMessage || e.message),true));
