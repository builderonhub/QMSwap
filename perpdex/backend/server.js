import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve, sep, extname } from "node:path";
import { Engine } from "./engine.js";

const dist = fileURLToPath(new URL("../frontend/dist/", import.meta.url));
const mime = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css" };
const rpcMethods = new Set(["eth_chainId","eth_blockNumber","eth_call","eth_getBalance","eth_getCode",
  "eth_getTransactionCount","eth_getTransactionReceipt","eth_getTransactionByHash","eth_sendRawTransaction",
  "eth_getBlockByNumber","eth_getBlockByHash","eth_gasPrice","eth_estimateGas","eth_maxPriorityFeePerGas","eth_feeHistory","net_version"]);

async function body(req) {
  let value = "";
  for await (const data of req) {
    value += data;
    if (value.length > 32768) throw Error("Request too large.");
  }
  return JSON.parse(value);
}

export async function serve(options) {
  const engine = new Engine(options);
  await engine.refresh();
  let tickBusy = false;
  let syncError = false;
  async function tick() {
    if (tickBusy) return;
    tickBusy = true;
    try { await engine.refresh(); syncError = false; }
    catch (e) {
      if (!syncError) console.error("Matcher:", e.shortMessage || e.message);
      syncError = true;
    } finally { tickBusy = false; }
  }
  const server = createServer(async (req, res) => {
    const json = (status, data) => {
      res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify(data));
    };
    try {
      // The service binds to loopback. Restrict Host on the local faucet/RPC as well.
      if (options.local && !/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(req.headers.host || "")) return json(403, {error:"Host"});
      const path = new URL(req.url, "http://localhost").pathname;
      if (req.method === "POST" && (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host ||
          !req.headers["content-type"]?.startsWith("application/json"))) return json(403, {error:"Origin or content type"});
      if (req.method === "GET" && path === "/perpdex/api/config") return json(200, {
        marketFok: true, chainId: options.chainId, clearing: options.clearing.target, oracle: options.oracle.target, collateral: options.token,
        local: !!options.local, rpc: options.publicRpc, instance: options.instance
      });
      if (req.method === "GET" && path === "/perpdex/api/book") return json(200, { ...engine.book, syncError });
      if (
        req.method === "POST" &&
        path === "/perpdex/api/market-orders"
      ) {
        if (tickBusy || syncError) {
          return json(409,{
            error:"Matcher busy or not synchronized."
          });
        }

        tickBusy = true;

        try {
          const result = await engine.executeMarketFok(
            await body(req)
          );

          return json(202,result);
        } finally {
          tickBusy = false;
        }
      }

      if (req.method === "POST" && path === "/perpdex/api/orders") {
        const hash = await engine.add(await body(req));
        void tick();
        return json(202, { hash });
      }
      if (options.local && req.method === "POST" && path === "/perpdex/api/faucet") {
        const { address } = await body(req);
        await options.local.faucet(address);
        return json(200, { funded: true });
      }
      if (options.local && req.method === "POST" && path === "/perpdex/rpc") {
        const payload = await body(req);
        const handle = async p => {
          try {
            if (!rpcMethods.has(p.method)) throw Error("RPC method unavailable");
            const result = await options.local.rpc.request({ method: p.method, params: p.params || [] });
            return { jsonrpc:"2.0", id:p.id, result };
          } catch(e) { return { jsonrpc:"2.0", id:p.id, error:{code:-32000,message:e.message} }; }
        };
        if (Array.isArray(payload) && payload.length > 50) return json(400, {error:"Batch too large"});
        return json(200, Array.isArray(payload) ? await Promise.all(payload.map(handle)) : await handle(payload));
      }
      if (req.method !== "GET") return json(404, {error:"Not found"});
      if (path === "/" || path === "/perpdex") { res.writeHead(302,{Location:"/perpdex/"}); return res.end(); }
      if (!path.startsWith("/perpdex/")) return json(404, {error:"Not found"});
      const file = resolve(dist, decodeURIComponent(path.slice("/perpdex/".length)) || "index.html");
      if (!file.startsWith(resolve(dist) + sep)) return json(404, {error:"Not found"});
      const bytes = await readFile(file);
      res.writeHead(200, {"Content-Type":mime[extname(file)] || "application/octet-stream", "X-Content-Type-Options":"nosniff"});
      res.end(bytes);
    } catch (e) {
      if (e.code === "ENOENT") return json(404, {error:"Not found"});
      json(400,{ error: String(e.reason || e.shortMessage || e.message).slice(0,250) });
    }
  });
  server.requestTimeout = 20000;
  const port = Number(process.env.PERP_PORT || 5180);
  await new Promise((ok, fail) => server.once("error",fail).listen(port,"127.0.0.1",ok));
  const timer = setInterval(tick, 1400);
  server.on("close", () => clearInterval(timer));
  console.log("QMS PerpDEX • http://127.0.0.1:" + server.address().port + "/perpdex/");
  return { server, engine, tick };
}
