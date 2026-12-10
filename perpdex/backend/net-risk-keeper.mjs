import {readFileSync,writeFileSync,openSync,closeSync,renameSync,existsSync,unlinkSync} from 'node:fs';
import {readMarket} from './net-matching.mjs';
const bytes=h=>Uint8Array.from(Buffer.from(h.slice(2),'hex'));
// Persistent cap counts worst-case submitted gas, never resets on restart.
// Uncertain broadcast is latched before sending. No automatic retry.
export function createGasBudget({file,scope,cap,maxGasPrice,maxGas=1500000n}){
 if(typeof cap!=='bigint'||cap<=0n||typeof maxGasPrice!=='bigint'||maxGasPrice<=0n)throw Error('explicit gas cap required');
 if(!file||!scope)throw Error('budget scope required');
 const lock=file+'.lock';let fd=openSync(lock,'wx');
 function save(v){const temp=file+'.tmp';writeFileSync(temp,JSON.stringify(v),{mode:0o600});renameSync(temp,file);}
 let state;
 try{state=existsSync(file)?JSON.parse(readFileSync(file,'utf8')):{scope,cap:String(cap),used:'0',pending:null,halted:false};if(state.scope!==scope||state.cap!==String(cap)||BigInt(state.used)<0n||BigInt(state.used)>cap)throw Error('budget scope mismatch');save(state);}catch(e){closeSync(fd);unlinkSync(lock);throw e;}
 function reserve(gas,price){if(state.halted||state.pending)throw Error('pending or halted keeper');if(gas<=0n||gas>maxGas||price<=0n||price>maxGasPrice)throw Error('gas ceiling');const cost=gas*price;if(BigInt(state.used)+cost>cap)throw Error('budget exhausted');state={...state,used:String(BigInt(state.used)+cost),pending:'uncertain'};save(state);return cost;}
 function submitted(hash){if(state.pending!=='uncertain'||!/^0x[0-9a-fA-F]{64}$/.test(hash))throw Error('submission journal');state={...state,pending:hash};save(state);}
 function confirmed(receipt){if(!state.pending||state.pending==='uncertain')throw Error('unknown transaction');state={...state,pending:null,halted:receipt.status!==1};save(state);}
 return {reserve,submitted,confirmed,status:()=>({...state}),close(){if(fd!==null){closeSync(fd);fd=null;unlinkSync(lock);}}};
}
export function createRiskKeeper({contract,provider,executor,matcher,mm,feed,service,budget,features=false}){
 let busy=false;
 async function send(method,args,escrow=null){const fee=await provider.getFeeData(),price=fee.gasPrice;if(!price||price<=0n)throw Error('gas price unavailable');await method.staticCall(...args);const estimate=await method.estimateGas(...args),gas=(estimate*125n+99n)/100n;if(escrow!==null&&escrow<gas*price)return {status:'unfunded'};if(await provider.getBalance(executor.address)<gas*price)return {status:'keeper gas low'};budget.reserve(gas,price);const tx=await method(...args,{gasLimit:gas,gasPrice:price});budget.submitted(tx.hash);return {status:'submitted',hash:tx.hash};}
 async function tick(){if(busy)return {status:'busy'};busy=true;try{const state=budget.status();if(state.halted||state.pending==='uncertain')return {status:'halted',pending:state.pending};if(state.pending){const r=await provider.getTransactionReceipt(state.pending);if(!r)return {status:'pending',hash:state.pending};budget.confirmed(r);return {status:r.status===1?'confirmed':'halted',hash:state.pending};}
 const c=contract.connect(executor),block=await provider.getBlock('latest'),now=BigInt(block.timestamp);const snapshots=[];let skipped=0,lastSkip=null;
 // Liquidation before new fills. No synthetic prices, no automatic market-wide emergency settlement.
 for(let m=0;m<2;m++){const s=await readMarket(contract,m,block.number);snapshots.push(s);const f=await feed(m,block);if(!f.fresh||f.observed>now||now-f.observed>45n)continue;const unsafe=[];for(const a of s.positions.keys()){const r=await contract.liquidationState(a,m,f.mark,{blockTag:block.number});if(r.insolvent)return {status:'insolvency',market:m,trader:a};if(r.unsafe)unsafe.push(a);}
 for(const a of unsafe){if(a.toLowerCase()===mm.address.toLowerCase())return {status:'mm-risk',market:m};const expiry=f.observed+60n;const digest=bytes(await contract.liquidationDigest(a,m,f.mark,f.observed,expiry));const [sig,msig]=await Promise.all([matcher.signMessage(digest),mm.signMessage(digest)]);const r=await send(c.liquidate,[a,m,f.mark,f.observed,expiry,sig,msig]);return {...r,kind:'liquidation',market:m,trader:a};}}
 // TP/SL takes priority over normal limits. The contract validates the actual
 // trigger, full reduce-only size, nonce, signature, and user-funded escrow.
 if(features){for(let m=0;m<2;m++){
  const f=await feed(m,block);if(!f.fresh||f.observed>now||now-f.observed>45n)continue;
  for(const [a,size] of snapshots[m].positions){
   if(a.toLowerCase()===mm.address.toLowerCase()||size===0n)continue;
   if(!await contract.protectionTriggered(a,m,f.mark))continue;
   const t=await contract.protections(a,m);if(t.escrow===0n)continue;
   const buy=size<0n,qty=size<0n?-size:size,limit=buy?(f.mark*10050n+9999n)/10000n:f.mark*9950n/10000n;
   let q;try{q=await service.quote({trader:a,market:m,buy,qty,limit,reduceOnly:true,leverage:1,protection:true});}catch(e){skipped++;lastSkip={trader:a,reason:String(e.shortMessage||e.message).slice(0,160)};continue;}
   if(q.status!=="ready"){skipped++;lastSkip={trader:a,reason:q.status};continue;}
   const r=await send(c.executeProtection,[q.request,q.fills,q.signature,q.mmSignature],t.escrow);
   if(r.status==='unfunded'){skipped++;lastSkip={trader:a,reason:'TP/SL escrow below gas estimate'};continue;}return {...r,kind:'protection',market:m,trader:a};
  }
 }}
 // Settle non-zero hourly funding only; zero funding needs no keeper gas.
 // Every trade also settles any due hour atomically before position changes.
 if(features){for(let m=0;m<2;m++){
  if(snapshots[m].positions.size===0)continue;const f=await feed(m,block);if(!f.fresh||f.observed>now||now-f.observed>45n)continue;
  const preview=await contract.fundingPreview(m,f.mark);if(!preview.due||preview.rate===0n)continue;
  const expiry=f.observed+60n,sig=await matcher.signMessage(bytes(await contract.markDigest(m,f.mark,f.observed,expiry)));
  const r=await send(c.settleFunding,[m,f.mark,f.observed,expiry,sig]);return {...r,kind:'funding',market:m};
 }}
 for(let m=0;m<2;m++){const s=snapshots[m];for(const o of [...s.orders].sort((a,b)=>a.id<b.id?-1:1)){const escrow=await contract.executionEscrow(o.id);if(escrow===0n){skipped++;lastSkip={id:o.id,reason:'no execution escrow'};continue;}if(o.expiry<=now||o.epoch!==s.epoch){const r=await send(c.cancelLimit,[o.id],escrow);if(r.status==='unfunded'){skipped++;lastSkip={id:o.id,reason:'execution escrow below gas estimate'};continue;}return {...r,kind:'cancel',id:o.id};}let q;try{q=await service.quote({market:m,orderId:o.id});}catch(e){skipped++;lastSkip={id:o.id,reason:String(e.shortMessage||e.message||e).slice(0,160)};continue;}if(q.status!=='ready'&&q.status!=='partial'){skipped++;lastSkip={id:o.id,reason:q.status};continue;}
 // Partial fills do not release escrow; budget is still charged conservatively.
 const r=await send(c.execute,[q.request,q.fills,q.signature,q.mmSignature],escrow);if(r.status==='unfunded'){skipped++;lastSkip={id:o.id,reason:'execution escrow below gas estimate'};continue;}return {...r,kind:'fill',id:o.id};}}
 return {status:'idle',skipped,lastSkip};}finally{busy=false;}}
 return {tick};
}
