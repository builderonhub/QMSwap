// Actual deterministic execution-plan builder for QMSNetClearing.
// All input must be from one RPC block + a fresh authenticated market feed.
// BigInt prices/quantity are 6dp, cash is 12dp. No transactions or synthetic data.
export const U=1_000_000n, CASH=U*U;
const BPS=10000n, abs=x=>x<0n?-x:x, min=(a,b)=>a<b?a:b, max=(a,b)=>a>b?a:b;
const ceil=(a,b)=>(a+b-1n)/b;
const assert=(v,msg)=>{if(!v)throw Error(msg)};
const norm=a=>String(a).toLowerCase();
const floor=800000n*CASH, marketCap=100000n*CASH, totalCap=200000n*CASH;
export function mmLevels({mark,position=0n,otherExposure=0n,available,levelNotional=10000n*CASH,levels=5,closeQty=0n,closeBuy=null}){
  assert(mark>0n&&available>=0n&&otherExposure>=0n&&Number.isInteger(levels)&&levels>0&&levels<=8&&levelNotional>0n,'MM snapshot');
  const inventory=abs(position)*mark;
  const skew=min(15n,inventory*15n/marketCap);
  const out=[];
  for(const buy of [true,false]){
    const reduce=position!==0n&&(position>0n)!==buy;
    let reducing=reduce?abs(position):0n;
    const closeTarget=closeBuy===buy?closeQty:0n;
    const depthQty=ceil(max(reducing,closeTarget),BigInt(levels));
    let budget=max(0n,min(min(marketCap-inventory,totalCap-otherExposure-inventory),(available-floor)*10000n/10002n));
    for(let i=1;i<=levels;i++){
      // Inventory-reducing quotes tighten; risk-increasing quotes widen.
      const spread=max(3n,5n*BigInt(i)+(reduce?-skew:skew));
      const price=buy?mark*(BPS-spread)/BPS:ceil(mark*(BPS+spread),BPS);
      const capacity=max(levelNotional/price,depthQty);
      let qty=min(capacity,reducing);
      reducing-=qty;
      if(qty<capacity&&budget>0n){const add=min(capacity-qty,budget/price);qty+=add;budget-=add*price;}
      if(qty>0n)out.push({id:0n,revision:0n,buy,price,remaining:qty,level:i});
    }
  }
  return out;
}
function eligibleQty(row,req,positions){
  if(!row.reduceOnly)return row.remaining;
  const p=positions.get(norm(row.trader))||0n;
  return p!==0n&&(p>0n)!==row.buy?min(abs(p),row.remaining):0n;
}
export function buildPlan({request,orders,mmQuotes=[],positions=new Map(),now}){
  const r={...request};assert(r.market===0||r.market===1,'market');assert(typeof r.buy==='boolean'&&typeof r.reduceOnly==='boolean'&&r.qty>0n&&r.limit>0n&&r.mark>0n&&r.leverage>=1&&r.leverage<=100,'request');
  assert(r.observed<=now&&now-r.observed<=60n&&r.expiry>=now&&r.expiry<=r.observed+90n,'stale price');
  const owner=norm(r.trader), pos=new Map(positions);let remaining=r.qty;
  if(r.reduceOnly){const p=pos.get(owner)||0n;assert(p!==0n&&(p>0n)!==r.buy&&r.qty<=abs(p),'reduce only');}
  const rows=orders.filter(o=>o.market===r.market&&o.buy!==r.buy&&norm(o.trader)!==owner&&o.remaining>0n&&o.expiry>now&&o.epoch===r.epoch&&(r.orderId===0n||o.id<r.orderId)).map(o=>({...o,price:o.limit}));
  for(const o of mmQuotes)if(o.buy!==r.buy&&o.remaining>0n)rows.push({...o});
  rows.sort((a,b)=>a.price===b.price?(a.id===b.id?((a.level||0)-(b.level||0)):a.id===0n?1:b.id===0n?-1:a.id<b.id?-1:1):(a.price<b.price?-1:1)*(r.buy?1:-1));
  const fills=[];let value=0n;
  for(const o of rows){if(!remaining||fills.length===16)break;if(r.buy?o.price>r.limit:o.price<r.limit)break;if(o.price*BPS<r.mark*9950n||o.price*BPS>r.mark*10050n)continue;if(o.cap!==undefined&&o.price>o.cap)continue;
    const qty=min(remaining,eligibleQty(o,r,pos));if(!qty)continue;fills.push({id:o.id,revision:o.revision,qty,price:o.price});remaining-=qty;value+=qty*o.price;
    if(o.id!==0n){const key=norm(o.trader);pos.set(key,(pos.get(key)||0n)+(o.buy?qty:-qty));}
  }
  if(r.orderId===0n&&remaining>0n)return {status:'no-liquidity',fills:[],remaining:r.qty,fillableQty:r.qty-remaining};
  if(!fills.length)return {status:'waiting',fills:[],remaining:r.qty};
  r.qty-=remaining;
  return {status:remaining?'partial':'ready',request:r,fills,remaining,averagePrice:value/r.qty,notional:value};
}
// ethers v6 contract & signers are passed by the backend, so this module
// can be unit-tested without ethers or a blockchain. A successful staticCall
// must still be performed with the actual sender before submitting on chain.
export async function signPlan(contract,plan,matcher,mm){
  assert(plan.status==='ready'||plan.status==='partial','no plan');
  const h=await contract.digest(plan.request,plan.fills);
  const bytes=Uint8Array.from(h.slice(2).match(/../g).map(v=>parseInt(v,16)));
  return {...plan,signature:await matcher.signMessage(bytes),mmSignature:plan.fills.some(f=>f.id===0n)?await mm.signMessage(bytes):'0x'};
}
// Snapshot only active orders, not historical IDs. Expired orders are included
// in the raw snapshot but never in execution plans. Caller must cancel them.
export async function readMarket(contract,market,blockTag){
  const opt={blockTag};const ids=await contract.activeOrders(market,opt);
  const orders=await Promise.all(ids.map(async id=>{const o=await contract.orders(id,opt);return {id,trader:o.trader,market:Number(o.market),buy:o.buy,reduceOnly:o.reduceOnly,leverage:Number(o.leverage),limit:o.limit,cap:o.cap,remaining:o.remaining,reserved:o.reserved,expiry:o.expiry,revision:o.revision,epoch:o.epoch};}));
  const addresses=await contract.activeParticipants(market,opt);
  const positions=new Map(await Promise.all(addresses.map(async a=>[norm(a),(await contract.positions(a,market,opt)).size])));
  return {orders,positions,epoch:await contract.marketEpoch(market,opt)};
}