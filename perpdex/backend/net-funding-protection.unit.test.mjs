import test from 'node:test';
import assert from 'node:assert/strict';
import {createRiskKeeper} from './net-risk-keeper.mjs';
const A='0x'+'1'.repeat(40),M='0x'+'2'.repeat(40),K='0x'+'3'.repeat(40),mark=48000000000n,now=1700000000n;
function fixture({trigger=false,rate=0n,escrow=100000n,stale=false}={}){
 const sent=[],quotes=[],state={pending:null,halted:false};
 const method=name=>Object.assign(async(...args)=>{sent.push({name,args});return {hash:'0x'+'a'.repeat(64)};},{staticCall:async()=>{},estimateGas:async()=>100n});
 const contract={activeOrders:async()=>[],activeParticipants:async m=>m===0?[A,M]:[],positions:async a=>({size:a===A?10000n:-10000n}),marketEpoch:async()=>0n,liquidationState:async()=>({unsafe:false,insolvent:false}),protectionTriggered:async()=>trigger,protections:async()=>({escrow}),fundingPreview:async()=>({rate,due:true}),markDigest:async()=>('0x'+'01'.repeat(32)),executeProtection:method('protection'),settleFunding:method('funding')};contract.connect=()=>contract;
 const provider={getBlock:async()=>({timestamp:Number(now),number:1}),getFeeData:async()=>({gasPrice:2n}),getBalance:async()=>100000n,getTransactionReceipt:async()=>({status:1})};
 const budget={status:()=>state,reserve:()=>{state.pending='uncertain';},submitted:hash=>{state.pending=hash;},confirmed:()=>{state.pending=null;}};
 const service={quote:async x=>{quotes.push(x);return {status:'ready',request:x,fills:[],signature:'sig',mmSignature:'mm'};}};
 const keeper=createRiskKeeper({contract,provider,executor:{address:K},matcher:{signMessage:async()=> 'sig'},mm:{address:M},feed:async()=>({fresh:!stale,mark,observed:now}),service,budget,features:true});return {keeper,sent,quotes};
}
test('TP/SL uses full reduce-only position, priority before funding, one submission',async()=>{const f=fixture({trigger:true,rate:100n});const r=await f.keeper.tick();assert.equal(r.kind,'protection');assert.equal(f.sent.length,1);assert.equal(f.quotes[0].qty,10000n);assert.equal(f.quotes[0].reduceOnly,true);assert.equal(f.quotes[0].buy,false);assert.equal(f.quotes[0].protection,true);assert.equal((await f.keeper.tick()).status,'confirmed');assert.equal(f.sent.length,1);});
test('nonzero hourly funding gets one bounded transaction; zero funding never sends',async()=>{const f=fixture({rate:100n});assert.equal((await f.keeper.tick()).kind,'funding');assert.equal(f.sent[0].name,'funding');const zero=fixture();assert.equal((await zero.keeper.tick()).status,'idle');assert.equal(zero.sent.length,0);});
test('TP/SL lacking escrow or fresh price cannot send',async()=>{for(const cfg of [{trigger:true,escrow:1n},{trigger:true,stale:true}]){const f=fixture(cfg);assert.equal((await f.keeper.tick()).status,'idle');assert.equal(f.sent.length,0);}});
