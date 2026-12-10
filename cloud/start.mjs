import fs from "node:fs";
import path from "node:path";
import {spawn} from "node:child_process";
import {createServer} from "node:http";
import {timingSafeEqual} from "node:crypto";
import {
    Contract,Wallet,JsonRpcProvider,getAddress,
    formatUnits
} from "ethers";

function env(name){
    const value=process.env[name]?.trim();

    if(!value){
        throw Error("Missing environment variable: "+name);
    }

    return value;
}

const state="/data/qmswap";

const cfg={
    chainId:19480,
    publicRpc:env("PERP_PUBLIC_RPC_URL"),
    collateral:getAddress(env("PERP_USDC_ADDRESS")),
    clearing:getAddress(env("PERP_CLEARING_ADDRESS")),
    oracle:getAddress(env("PERP_ORACLE_ADDRESS")),
    matcher:getAddress(env("PERP_MATCHER_ADDRESS")),
    publisher:getAddress(env("PERP_PUBLISHER_ADDRESS"))
};

if(new URL(cfg.publicRpc).protocol!=="https:"){
    throw Error("Public RPC must use HTTPS.");
}

const proxySecret=env("QMS_PROXY_SECRET");

if(proxySecret.length<32){
    throw Error("Proxy secret must contain at least 32 characters.");
}

const matcherKey=env("PERP_MATCHER_KEY");
const publisherKey=env("PERP_PUBLISHER_KEY");
const makerKey=env("PERP_MAKER_KEY");

const rpc=env("QMS_RPC_URL");

const provider=new JsonRpcProvider(
    rpc,undefined,{cacheTimeout:-1}
);

const matcher=new Wallet(matcherKey,provider);
const publisher=new Wallet(publisherKey,provider);
const maker=new Wallet(makerKey,provider);

if(
    matcher.address!==cfg.matcher ||
    publisher.address!==cfg.publisher ||
    new Set([
        matcher.address,
        publisher.address,
        maker.address
    ]).size!==3
){
    throw Error("Wallet role mismatch.");
}

if((await provider.getNetwork()).chainId!==19480n){
    throw Error("Expected QMS Testnet.");
}

const clearing=new Contract(cfg.clearing,[
    "function collateral() view returns(address)",
    "function oracle() view returns(address)",
    "function matcher() view returns(address)",
    "function available(address) view returns(uint256)"
],provider);

const oracle=new Contract(cfg.oracle,[
    "function publisher() view returns(address)",
    "function MAX_AGE() view returns(uint256)"
],provider);

const token=new Contract(cfg.collateral,[
    "function symbol() view returns(string)",
    "function decimals() view returns(uint8)"
],provider);

if(
    getAddress(await clearing.collateral())!==cfg.collateral ||
    getAddress(await clearing.oracle())!==cfg.oracle ||
    getAddress(await clearing.matcher())!==cfg.matcher ||
    getAddress(await oracle.publisher())!==cfg.publisher ||
    await oracle.MAX_AGE()!==120n ||
    await token.symbol()!=="tUSDC" ||
    await token.decimals()!==6n
){
    throw Error("Contract configuration mismatch.");
}

fs.mkdirSync(state,{recursive:true});

fs.writeFileSync(
    path.join(state,"backend-config.json"),
    JSON.stringify(cfg,null,2)
);

// All SQLite data stays on the persistent volume.
const dbDir="/data/qmswap/database";
fs.mkdirSync(dbDir,{recursive:true});

const dbPath=path.resolve("perpdex/var");

if(!fs.existsSync(dbPath)){
    fs.symlinkSync(dbDir,dbPath,"dir");
}

if(fs.realpathSync(dbPath)!==fs.realpathSync(dbDir)){
    throw Error("Database must use persistent storage.");
}

const database=path.join(
    dbDir,cfg.clearing+".sqlite"
);

// A new database must not discard an in-flight matcher transaction.
if(
    !fs.existsSync(database) &&
    await provider.getTransactionCount(matcher.address,"pending")
        !==await provider.getTransactionCount(matcher.address,"latest")
){
    throw Error("Matcher has pending transactions. Migration required.");
}

console.log("QMSWAP CLOUD START");
console.log("Chain:",19480);
console.log("Clearing:",cfg.clearing);
console.log("Oracle:",cfg.oracle);
console.log("Collateral:",cfg.collateral);
console.log("Maker:",maker.address);
console.log("Maker margin:",formatUnits(
    await clearing.available(maker.address),6
),"tUSDC");

const common={
    PATH:process.env.PATH,
    HOME:process.env.HOME,
    NODE_ENV:"production",
    QMS_V6_STATE:state,
    QMS_RPC_URL:rpc,
    PERP_PUBLIC_RPC_URL:cfg.publicRpc,
    PERP_CLEARING_ADDRESS:cfg.clearing,
    PERP_ORACLE_ADDRESS:cfg.oracle,
    PERP_USDC_ADDRESS:cfg.collateral,
    PERP_PORT:"5180"
};

let stopping=false;

const children=new Map();

function launch(name,file,args,extra){
    if(stopping) return;

    const child=spawn(process.execPath,[file,...args],{
        cwd:process.cwd(),
        env:{...common,...extra},
        stdio:"inherit"
    });

    children.set(name,child);

    child.once("exit",(code,signal)=>{
        children.delete(name);

        console.error(name,"stopped",code,signal);

        if(!stopping){
            setTimeout(
                ()=>launch(name,file,args,extra),
                15000
            );
        }
    });

    child.once("error",()=>{
        console.error(name,"could not start.");
    });
}

launch(
    "matcher",
    "perpdex/backend/qms.js",
    [],
    {PERP_MATCHER_KEY:matcherKey}
);

launch(
    "oracle",
    "scripts/oracle-publisher.mjs",
    [],
    {PERP_PUBLISHER_KEY:publisherKey}
);

launch(
    "maker",
    "scripts/auto-market-maker.mjs",
    ["run"],
    {
        PERP_MAKER_KEY:makerKey,
        QMS_MAKER_MAX_QUOTE:
            process.env.QMS_MAKER_MAX_QUOTE||"10000"
    }
);

const routes={
    "/perpdex/api/config":"GET",
    "/perpdex/api/book":"GET",
    "/perpdex/api/orders":"POST",
    "/perpdex/api/market-orders":"POST"
};

function authenticated(value){
    const a=Buffer.from(String(value||""));
    const b=Buffer.from(proxySecret);

    return a.length===b.length &&
        timingSafeEqual(a,b);
}

const server=createServer(async(req,res)=>{
    function json(status,data){
        res.writeHead(status,{
            "Content-Type":"application/json",
            "Cache-Control":"no-store"
        });
        res.end(JSON.stringify(data));
    }

    if(req.url==="/health"){
        return json(
            children.size===3?200:503,
            {service:"qmswap",workers:children.size}
        );
    }

    if(!authenticated(req.headers["x-qms-proxy-secret"])){
        return json(403,{error:"Forbidden"});
    }

    if(!Object.hasOwn(routes,req.url) ||
       routes[req.url]!==req.method){
        return json(404,{error:"Unknown API"});
    }

    try{
        let body;

        if(req.method==="POST"){
            let size=0;
            const chunks=[];

            for await(const chunk of req){
                size+=chunk.length;

                if(size>32768){
                    return json(413,{
                        error:"Order payload too large"
                    });
                }

                chunks.push(chunk);
            }

            body=Buffer.concat(chunks);
        }

        const response=await fetch(
            "http://127.0.0.1:5180"+req.url,
            {
                method:req.method,
                headers:{
                    "Content-Type":"application/json"
                },
                body,
                signal:AbortSignal.timeout(20000)
            }
        );

        return json(
            response.status,
            await response.json()
        );

    }catch{
        return json(503,{
            error:req.method==="POST"
                ? "Submission state unknown. Check account before retrying."
                : "Matching engine temporarily unavailable."
        });
    }
});

server.requestTimeout=30000;

server.listen(
    Number(process.env.PORT||8080),
    "0.0.0.0",
    ()=>console.log("Public API ready.")
);

function shutdown(){
    if(stopping) return;

    stopping=true;
    server.close();

    for(const child of children.values()){
        child.kill("SIGTERM");
    }

    provider.destroy();

    setTimeout(()=>{
        for(const child of children.values()){
            child.kill("SIGKILL");
        }
        process.exit(0);
    },5000);
}

process.on("SIGTERM",shutdown);
process.on("SIGINT",shutdown);