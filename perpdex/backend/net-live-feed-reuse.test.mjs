import test from 'node:test';import assert from 'node:assert/strict';import {aggregate,createLiveFeed} from './net-live-feed.mjs';
const ct=1700000000,now=(ct+17)*1000,block={number:100,timestamp:ct};const opts={provider:{getBlock:async()=>block},clock:()=>now};
const candles=[[ct*1000,'48000','48000','48000','48000','1',ct*1000+999,'1',2]];
const fetcher=async u=>u.includes('binance')?{ok:true,json:async()=>candles}:{ok:false,status:403};
test('cold start, block 17 seconds behind, historical candle available without waiting',async()=>{const f=await createLiveFeed({...opts,fetcher})(0);assert.equal(f.fresh,true);assert.equal(f.observed,BigInt(ct));assert.equal(f.mark,48000000000n);assert.deepEqual(f.sources,['Binance']);});
test('never use future or expired sample',()=>{for(const time of [now,now-46000])assert.equal(aggregate([{source:'Binance',price:'48000',time}],now,BigInt(ct)).fresh,false);});
test('all API failures with no prior mark fail closed',async()=>assert.equal((await createLiveFeed({...opts,fetcher:async()=>({ok:false,status:403})})(0)).fresh,false));
test('same-second accepted mark remains unchanged',async()=>{const contract={lastObserved:async()=>BigInt(ct),lastMark:async()=>48001000000n};const f=await createLiveFeed({...opts,fetcher,contract})(0);assert.equal(f.mark,48001000000n);assert.equal(f.observed,BigInt(ct));});
test('empty candle not treated as trade',async()=>{const f=await createLiveFeed({...opts,fetcher:async u=>u.includes('binance')?{ok:true,json:async()=>[[...candles[0].slice(0,8),0]]}:{ok:false,status:403}})(0);assert.equal(f.fresh,false);});
