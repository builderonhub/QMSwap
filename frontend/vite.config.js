import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
const frontendFile=name=>fileURLToPath(new URL(name,import.meta.url));
const pages=["index","swap","portfolio","history","liquidity","market"];
const enabled=process.env.QMS_PERP_ENABLED==="1";
const port=Number(process.env.PERP_PORT||5180);
const proxy=enabled?{"^/perpdex/api/":{target:"http://127.0.0.1:"+port,changeOrigin:false}}:{};
function middleware(req,res,next){
  const pathname=(req.url||"").split("?")[0];
  // QMSwap reference chart: public market data only.
  if(pathname === "/qms-chart/api/candles") {
    const reply = (status, data) => {
      res.writeHead(status, {
        "Content-Type":"application/json; charset=utf-8",
        "Cache-Control":"no-store"
      });
      res.end(JSON.stringify(data));
    };

    if(req.method !== "GET") {
      return reply(405,{error:"Method not allowed"});
    }

    const query = new URL(req.url,"http://localhost").searchParams;
    const symbol = query.get("symbol");
    const interval = query.get("interval");

    if(!["BTCUSDT","ETHUSDT"].includes(symbol) ||
       !["1m","5m","15m","1h","4h","1d"].includes(interval)) {
      return reply(400,{error:"Unsupported market"});
    }

    void (async()=>{
      try {
        const url = new URL(
          "https://data-api.binance.vision/api/v3/klines"
        );

        url.searchParams.set("symbol",symbol);
        url.searchParams.set("interval",interval);
        url.searchParams.set("limit","120");

        const response = await fetch(url,{
          signal:AbortSignal.timeout(10000)
        });

        if(!response.ok) {
          throw Error("Market data HTTP " + response.status);
        }

        const rows = await response.json();

        if(!Array.isArray(rows) || rows.length < 2) {
          throw Error("No candle data");
        }

        const candles = rows.map(r=>({
          time:Number(r[0]),
          open:Number(r[1]),
          high:Number(r[2]),
          low:Number(r[3]),
          close:Number(r[4]),
          volume:Number(r[5])
        }));

        if(candles.some(c=>
          !Object.values(c).every(Number.isFinite) ||
          c.low <= 0 ||
          c.high < Math.max(c.open,c.close) ||
          c.low > Math.min(c.open,c.close)
        )){
          throw Error("Invalid market data");
        }

        reply(200,{
          symbol,
          interval,
          source:"Binance Spot",
          receivedAt:Date.now(),
          candles
        });
      } catch(error) {
        reply(503,{error:"Reference market data unavailable"});
      }
    })();

    return;
  }
  if(["/perpdex","/perpdex/","/perpdex/index.html","/faucet.html"].includes(pathname)){
    res.writeHead(302,{Location:"/"});res.end();return;
  }
  if(pathname==="/market"||pathname==="/market/") req.url="/market.html"+((req.url||"").includes("?")?"?"+req.url.split("?").slice(1).join("?"):"");
  if(!enabled&&pathname.startsWith("/perpdex/api/")){
    res.writeHead(503,{"Content-Type":"application/json","Cache-Control":"no-store"});
    res.end(JSON.stringify({error:"QMS Testnet Perpetual backend is not enabled."}));return;
  }
  next();
}
export default defineConfig({
  server:{proxy,fs:{allow:[frontendFile("./"),frontendFile("../perpdex/shared/"),frontendFile("../node_modules/")]}}, preview:{proxy},
  build:{rollupOptions:{input:pages.map(page=>frontendFile(page+".html"))}},
  plugins:[{
    name:"qmswap-core-pages",enforce:"post",
    configureServer(server){server.middlewares.use(middleware);},
    configurePreviewServer(server){server.middlewares.use(middleware);},
    generateBundle(options,bundle){
      this.emitFile({type:"asset",fileName:"market/index.html",source:bundle["market.html"].source});
      this.emitFile({type:"asset",fileName:"perpdex/index.html",source:'<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=/"><a href="/">Open QMSwap</a>'});
      const files=["qwap-deployment.js","vendor/ethers.js","deployments/qmswap-multipair-v6.json","deployments/qmswap-limit-order-v2.json"];
      for(const legacy of ["qmswap-limit-order-v1.json","qmswap-multipair-v6-staging.json"]){
        const file="deployments/"+legacy;if(existsSync(frontendFile(file)))files.push(file);
      }
      for(const fileName of files)this.emitFile({type:"asset",fileName,source:readFileSync(frontendFile(fileName))});
    }
  }]
});
