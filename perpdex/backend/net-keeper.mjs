import {readMarket} from './net-matching.mjs';
// One transaction per tick; no background loops, no automatic retry of an
// uncertain transaction. Test-only until a funded execution policy is added.
export function createNetKeeper({contract,provider,executor,service}){
 let busy=false,pending=null,halted=false;
 async function tick(){if(busy||halted)return {status:halted?'halted':'busy',hash:pending};busy=true;
 try{if(pending){const r=await provider.getTransactionReceipt(pending);if(!r)return {status:'pending',hash:pending};const hash=pending;pending=null;if(r.status!==1){halted=true;return {status:'halted',hash};}return {status:'confirmed',hash};}
 const b=await provider.getBlock('latest'),now=BigInt(b.timestamp);for(let m=0;m<2;m++){
 const s=await readMarket(contract,m,b.number);const orders=[...s.orders].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
 for(const o of orders){if(o.remaining===0n)continue;if(o.expiry<=now||o.epoch!==s.epoch){await contract.connect(executor).cancelLimit.staticCall(o.id);let tx;try{tx=await contract.connect(executor).cancelLimit(o.id);}catch(e){halted=true;throw e;}pending=tx.hash;return {status:'submitted',kind:'cancel',hash:pending,id:o.id};}
 let q;try{q=await service.quote({market:m,orderId:o.id});}catch{continue;}
 if(q.status!=='ready'&&q.status!=='partial')continue;
 let tx;try{tx=await contract.connect(executor).execute(q.request,q.fills,q.signature,q.mmSignature);}catch(e){halted=true;throw e;}pending=tx.hash;return {status:'submitted',kind:'fill',hash:pending,id:o.id};
 }}return {status:'idle'};
 }finally{busy=false;}}
 return {tick};
}
