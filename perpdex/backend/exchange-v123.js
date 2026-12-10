import {createServer} from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {Contract,JsonRpcProvider,Wallet,getAddress,getBytes,parseUnits,ZeroAddress,hexlify,randomBytes} from 'ethers';
import {EXCHANGE_ABI,TOKEN_ABI} from '../shared/exchange-v123-abi.js';
const state=process.env.QMS_EXCHANGE_STATE;
const cfg=JSON.parse(fs.readFileSync(path.join(state,'exchange-v123-config.json'),'utf8').replace(/^\uFEFF/,''));
const signer=new Wallet(process.env.QMS_QUOTE_KEY); delete process.env.QMS_QUOTE_KEY;
const qlpSigner=new Wallet(process.env.QMS_QLP_KEY);delete process.env.QMS_QLP_KEY;
const provider=new JsonRpcProvider(cfg.publicRpc,19480,{cacheTimeout:-1});
const c=new Contract(cfg.clearing,EXCHANGE_ABI,provider), token=new Contract(cfg.collateral,TOKEN_ABI,provider);
if(Number(cfg.chainId)!==19480||BigInt(await provider.send('eth_chainId',[]))!==19480n||getAddress(await c.quoteSigner())!==signer.address||getAddress(await c.collateral())!==getAddress(cfg.collateral)||getAddress(await c.treasury())!==getAddress(cfg.treasury)||await token.symbol()!=='tUSDC'||await token.decimals()!==6n) throw Error('V12.3 deployment mismatch');
if(getAddress(await c.qlp())!==qlpSigner.address||qlpSigner.address===signer.address||qlpSigner.address===getAddress(cfg.treasury))throw Error('QLP role mismatch');
const exec=await c.EXECUTION_FEE(), bond=await c.LIQUIDATION_BOND();
const symbols=['BTCUSDT','ETHUSDT'], names=['BTC-USDT','ETH-USDT'];
const U=1000000n, now=()=>Math.floor(Date.now()/1000), min=(a,b)=>a<b?a:b;
const num=v=>{if(typeof v!=='string'||!/^\d{1,78}$/.test(v)||BigInt(v)>=2n**256n)throw Error('Invalid integer');return BigInt(v);};
const market=v=>{if(v!==0&&v!==1)throw Error('Invalid market');return v;};
const level=v=>{if(!Number.isInteger(v)||v<1||v>100)throw Error('Invalid leverage');return v;};
const side=v=>{if(typeof v!=='boolean')throw Error('Invalid side');return v;};
const feeds=[null,null], inflight=[null,null];
async function price(m){market(m);const old=feeds[m];if(old&&Date.now()-old.fetched<1200&&now()-old.observed<=10)return old;if(inflight[m])return inflight[m];inflight[m]=(async()=>{const r=await fetch('https://data-api.binance.vision/api/v3/aggTrades?symbol='+symbols[m]+'&limit=1',{cache:'no-store',signal:AbortSignal.timeout(7000)});if(!r.ok)throw Error('Live price unavailable');const t=(await r.json())[0];if(!t||typeof t.p!=='string'||!/^\d{1,12}(\.\d+)?$/.test(t.p)||!Number.isSafeInteger(t.T)||Date.now()-t.T>10000||t.T-Date.now()>5000)throw Error('Live price unavailable');const [a,b='']=t.p.split('.');const mark=parseUnits(a+'.'+b.slice(0,6).padEnd(6,'0'),6);if(mark<=0n||mark>10n**14n)throw Error('Price out of range');return feeds[m]={market:m,symbol:names[m],mark:String(mark),observed:Math.floor(t.T/1000),fetched:Date.now(),fresh:true};})();try{return await inflight[m];}finally{inflight[m]=null;}}
async function block(){const b=await provider.getBlock('latest');if(!b||now()-b.timestamp>90||b.timestamp-now()>15)throw Error('QMS network unavailable');return b;}
// Deliberately bounded testnet reader. Refuse rather than silently drop old open orders. Production needs indexed events.
let snapshot, scanning;
async function scan(){if(snapshot&&Date.now()-snapshot.at<2500)return snapshot;if(scanning)return scanning;scanning=(async()=>{const b=await block();const opts={blockTag:b.number};const count=await c.orderCount(opts);if(count>1000n)throw Error('Testnet order index capacity (1000 historical orders) reached');const rows=[];for(let i=1n;i<=count;i+=12n){const group=[];for(let j=i;j<=count&&j<i+12n;j++)group.push(j);const values=await Promise.all(group.map(id=>c.orders(id,opts)));values.forEach((o,k)=>{if(o.status===1n&&o.expiry>BigInt(b.timestamp))rows.push({id:group[k],o});});}return snapshot={at:Date.now(),block:b,rows};})();try{return await scanning;}finally{scanning=null;}}
function pack({id,o}){return {id:String(id),trader:o.trader,market:Number(o.market),isBuy:o.isBuy,price:String(o.price),size:String(o.size),leverage:Number(o.leverage),expiry:String(o.expiry)};}
const band=(p,mark)=>{const d=p>mark?p-mark:mark-p;return d*10000n<=mark*20n;};
function best(rows,buy){return [...rows].sort((a,b)=>a.o.price===b.o.price?(a.id<b.id?-1:1):(buy?(a.o.price<b.o.price?-1:1):(a.o.price>b.o.price?-1:1)));}
function remainingValid(o,qty,p){const remainder=o.size-qty;return qty>0n&&qty<=o.size&&(qty*p+U-1n)/U>=U&&(remainder===0n||(remainder*o.cap+U-1n)/U>=U);}
async function signed(kind,maker,taker,trader,lev,limit,qty,p,b,f,a,z){if(now()-f.observed>10||now()-f.observed< -5)throw Error('Live price changed; retry');const expiry=b.timestamp+90;const digest=await c.matchDigest(kind,maker,taker,trader,lev,limit,qty,p,expiry,a,z);return {status:'ready',maker:String(maker),taker:String(taker),qty:String(qty),price:String(p),expiry:String(expiry),signature:await signer.signMessage(getBytes(digest))};}

// Sign an exact order only when requested. Wallet has no provider: it cannot send transactions.
async function rfq(kind,trader,m,buy,lev,limit,qty,p,b,f,refId=0n,remaining=0n){
 if(now()-f.observed>10||now()-f.observed< -5)throw Error('Live price changed; retry');
 const expiry=b.timestamp+60;
 const terms={kind,trader,market:m,buy,leverage:lev,limit:String(limit),qty:String(qty),price:String(p),expiry:String(expiry),refId:String(refId),remaining:String(remaining),salt:BigInt(hexlify(randomBytes(16))).toString()};
 const h=await c.rfqDigest(terms);const [signature,makerSignature]=await Promise.all([signer.signMessage(getBytes(h)),qlpSigner.signMessage(getBytes(h))]);
 return {status:'ready',route:'qlp',terms,signature,makerSignature,price:String(p),qty:String(qty),expiry:String(expiry)};
}
const qlpPrice=(mark,buy)=>buy?(mark*10005n+9999n)/10000n:mark*9995n/10000n;
async function qlpLimitQuote(input){
 const id=num(input.id),o=await c.orders(id);if(o.status!==1n||o.trader===qlpSigner.address)return {status:'waiting'};
 const [b,f]=await Promise.all([block(),price(Number(o.market))]);if(o.expiry<=BigInt(b.timestamp))return {status:'waiting'};
 const p=qlpPrice(BigInt(f.mark),o.isBuy);if((o.isBuy?p>o.price:p<o.price)||(o.isBuy&&p>o.cap))return {status:'waiting'};
 // Full order only on this RFQ route: peer Limit matching still supports partial fills.
 if(!await c.qlpCanOpen(o.size,p))return {status:'waiting'};
 const r=await rfq(1,o.trader,Number(o.market),o.isBuy,Number(o.leverage),o.price,o.size,p,b,f,id,o.size);
 try{await c.matchLimitRfq.staticCall(r.terms,r.signature,r.makerSignature);return r;}catch(e){if(e.code!=='CALL_EXCEPTION')throw e;return {status:'waiting'};}
}

async function marketQuote(input){const m=market(input.market),buy=side(input.isBuy),trader=getAddress(input.trader),qty=num(input.size),limit=num(input.limit),lev=level(input.leverage);if(qty<=0n||qty>10n**13n||limit<=0n||limit>10n**14n)throw Error('Size or limit invalid');const [s,f]=await Promise.all([scan(),price(m)]);const mark=BigInt(f.mark);const candidates=best(s.rows.filter(({o})=>o.market===BigInt(m)&&o.isBuy!==buy&&o.trader!==trader&&o.size>=qty&&(buy?o.price<=limit:o.price>=limit)&&band(o.price,mark)&&remainingValid(o,qty,o.price)),buy);for(const {id} of candidates){const a=await c.orders(id);if(a.status!==1n||a.expiry<=BigInt(s.block.timestamp)||a.size<qty||!remainingValid(a,qty,a.price))continue;const q=await signed(0,id,0,trader,lev,limit,qty,a.price,s.block,f,a.size,0);try{await c.takeMarket.staticCall(id,lev,limit,qty,q.price,q.expiry,q.signature,{from:trader,value:bond});return q;}catch(e){if(e.code!=='CALL_EXCEPTION')throw e;}}const p=qlpPrice(mark,buy);
 if((buy?p<=limit:p>=limit)&&trader!==qlpSigner.address&&await c.qlpCanOpen(qty,p)){
  const r=await rfq(0,trader,m,buy,lev,limit,qty,p,s.block,f);
  try{await c.takeRfq.staticCall(r.terms,r.signature,r.makerSignature,{from:trader,value:bond});return r;}catch(e){if(e.code!=='CALL_EXCEPTION')throw e;}
 }
 const v=(qty*mark+U-1n)/U;const available=await c.available(trader);if(available<(v+BigInt(lev)-1n)/BigInt(lev)+(v*5n+9999n)/10000n)return {status:'no-margin'};
 return {status:'no-liquidity'};}
async function closeQuote(input){const id=num(input.id),who=getAddress(input.trader),p=await c.positions(id);if(p.closed||p.buyer===ZeroAddress||![p.buyer,p.seller].includes(who))throw Error('Position not open or not yours');const buy=p.buyer===who;
 if((buy?p.seller:p.buyer)===qlpSigner.address){
  const [b,f]=await Promise.all([block(),price(Number(p.market))]);const priceNow=BigInt(f.mark);
  const r=await rfq(2,who,Number(p.market),buy,0,priceNow,p.size,priceNow,b,f,id,p.size);
  await c.closeRfq.staticCall(r.terms,r.signature,r.makerSignature,{from:who});return r;
 }
 const [s,f]=await Promise.all([scan(),price(Number(p.market))]);const candidates=best(s.rows.filter(({o})=>o.market===p.market&&o.isBuy===buy&&o.trader!==p.buyer&&o.trader!==p.seller&&o.size>=p.size&&band(o.price,BigInt(f.mark))&&remainingValid(o,p.size,o.price)),!buy);for(const {id:maker} of candidates){const a=await c.orders(maker);if(a.status!==1n||a.size<p.size||!remainingValid(a,p.size,a.price))continue;const q=await signed(2,maker,id,who,0,0,p.size,a.price,s.block,f,a.size,0);try{await c.closeWithOrder.staticCall(id,maker,q.price,q.expiry,q.signature,{from:who});return q;}catch(e){if(e.code!=='CALL_EXCEPTION')throw e;}}return {status:'no-liquidity'};}
async function pairQuote(input){const maker=num(input.maker),taker=num(input.taker);if(maker>=taker)throw Error('Invalid order priority');const [a,b,bl]=await Promise.all([c.orders(maker),c.orders(taker),block()]);if(a.status!==1n||b.status!==1n||a.expiry<=BigInt(bl.timestamp)||b.expiry<=BigInt(bl.timestamp)||a.trader===b.trader||a.market!==b.market||a.isBuy===b.isBuy)return {status:'waiting'};const p=a.price,qty=min(a.size,b.size);if((b.isBuy?p>b.price:p<b.price)||(b.isBuy&&p>b.cap)||!remainingValid(a,qty,p)||!remainingValid(b,qty,p))return {status:'waiting'};const f=await price(Number(a.market));if(!band(p,BigInt(f.mark)))return {status:'waiting'};return signed(1,maker,taker,ZeroAddress,0,0,qty,p,bl,f,a.size,b.size);}
async function liquidationQuote(input){const id=num(input.id),p=await c.positions(id);if(p.closed||p.buyer===ZeroAddress)return {status:'waiting'};const [bl,f]=await Promise.all([block(),price(Number(p.market))]);const r=await c.riskAt(id,f.mark);if(!r.buyUnsafe&&!r.sellUnsafe)return {status:'waiting'};const expiry=bl.timestamp+90;const digest=await c.liquidationDigest(id,f.mark,expiry);if(now()-f.observed>10)throw Error('Live price changed; retry');return {status:'ready',price:f.mark,expiry:String(expiry),signature:await signer.signMessage(getBytes(digest))};}
function keeperStatus(){try{const s=JSON.parse(fs.readFileSync(path.join(state,'exchange-v123-keeper-status.json'),'utf8'));return {online:s.clearing===cfg.clearing&&Date.now()-s.time<45000&&['watching','confirming'].includes(s.status),status:s.status};}catch{return {online:false,status:'offline'};}}
async function body(req){let s='';for await(const ch of req){s+=ch;if(s.length>16384)throw Error('Request too large');}return JSON.parse(s);}
const routes={'market-quote':marketQuote,'close-quote':closeQuote,'pair-quote':pairQuote,'qlp-limit-quote':qlpLimitQuote,'liquidation-quote':liquidationQuote};
const server=createServer(async(req,res)=>{const out=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(value));};try{const u=new URL(req.url,'http://localhost');const p=u.pathname.replace(/^\/perpdex\/api\//,'');if(req.method==='POST'&&((req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)||!req.headers['content-type']?.startsWith('application/json')))return out(403,{error:'Origin or content type'});if(req.method==='GET'&&p==='config')return out(200,{version:123,marketFok:true,direct:true,local:false,chainId:19480,clearing:cfg.clearing,collateral:cfg.collateral,quoteSigner:cfg.quoteSigner,qlp:cfg.qlp,rpc:cfg.publicRpc,executionFeeWei:String(exec),liquidationBondWei:String(bond)});if(req.method==='GET'&&p==='price')return out(200,await price(Number(u.searchParams.get('market'))));if(req.method==='GET'&&p==='book'){const r=await Promise.allSettled([price(0),price(1),scan()]);return out(200,{markets:r.slice(0,2).map((v,i)=>v.status==='fulfilled'?v.value:{market:i,symbol:names[i],mark:'0',fresh:false}),orders:r[2].status==='fulfilled'?r[2].value.rows.map(pack):[],syncError:r[2].status==='rejected',keeper:keeperStatus()});}if(req.method==='POST'&&Object.hasOwn(routes,p))return out(200,await routes[p](await body(req)));return out(404,{error:'Not found'});}catch(e){out(400,{error:String(e.reason||e.shortMessage||e.message||e).slice(0,250)});}});
server.requestTimeout=20000;server.listen(Number(process.env.PERP_PORT||5180),'127.0.0.1',()=>console.log('QMS V12.3 peer quote service | no blockchain writes'));