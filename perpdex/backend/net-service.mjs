// Backend entry point for the P0 clearing contract. No automatic tx submission.
// Feed is injected by the production adapter; must return a real observed price.
import {readMarket,mmLevels,buildPlan,signPlan} from './net-matching.mjs';
const abs=n=>n<0n?-n:n,max=(a,b)=>a>b?a:b;
export function createNetService({contract,provider,matcher,mm,feed,executor,clock=Date.now}){
  async function quote({trader,market,buy,reduceOnly=false,leverage,qty,limit,orderId=0n,protection=false}){
    if(market!==0&&market!==1)throw Error('market');
    const block=await provider.getBlock('latest'),now=BigInt(block.timestamp),tag=block.number;
    const wall=await clock();
    if(!Number.isFinite(wall)||Math.abs(wall/1000-block.timestamp)>60)throw Error('chain clock stale');
    const [s,f]=await Promise.all([readMarket(contract,market,tag),feed(market,block)]);
    if(!f.fresh||typeof f.mark!=='bigint'||typeof f.observed!=='bigint'||f.observed>now||now-f.observed>45n)throw Error('stale real price');
    const opt={blockTag:tag};let revision;
    if(orderId!==0n){const o=await contract.orders(orderId,opt);if(o.remaining===0n||o.expiry<=now||o.epoch!==s.epoch||Number(o.market)!==market)throw Error('inactive order');trader=o.trader;buy=o.buy;reduceOnly=o.reduceOnly;leverage=Number(o.leverage);qty=o.remaining;limit=o.limit;revision=o.revision;}
    else revision=await contract.nonce(trader,opt);
    const [current,other,otherMark,available]=await Promise.all([contract.positions(mm.address,market,opt),contract.positions(mm.address,1-market,opt),contract.lastMark(1-market,opt),contract.available(mm.address,opt)]);
    const mmQuotes=mmLevels({mark:f.mark,position:current.size,otherExposure:max(other.cost,abs(other.size)*otherMark),available,closeQty:reduceOnly?qty:0n,closeBuy:reduceOnly?!buy:null});
    const request={trader,market,buy,reduceOnly,leverage,qty,limit,orderId,revision,epoch:s.epoch,mark:f.mark,observed:f.observed,expiry:f.observed+60n};
    const p=buildPlan({request,orders:s.orders,mmQuotes,positions:s.positions,now});
    if(p.status!=='ready'&&p.status!=='partial'){
      if(reduceOnly&&p.status==='no-liquidity')console.warn('[close-quote]',JSON.stringify({market,buy,qty:String(qty),fillable:String(p.fillableQty??0n),limit:String(limit),mark:String(f.mark),mmSize:String(current.size),mmAvailable:String(available),otherExposure:String(max(other.cost,abs(other.size)*otherMark))}));
      return p;
    }
    const signed=await signPlan(contract,p,matcher,mm);
    // User Market executes from the user's wallet; Limit is executed by Keeper.
    // A dry run checks exact state, balances, signatures, and contract invariants.
    // A subsequent race or expired signature can still revert on chain.
    if(protection){if(orderId!==0n||!reduceOnly)throw Error("protection request");await contract.executeProtection.staticCall(signed.request,signed.fills,signed.signature,signed.mmSignature,{from:executor});}
    else await contract.execute.staticCall(signed.request,signed.fills,signed.signature,signed.mmSignature,{from:orderId===0n?trader:executor});
    return signed;
  }
  return {quote};
}
