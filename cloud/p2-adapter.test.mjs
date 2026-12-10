import test from 'node:test';import assert from 'node:assert/strict';import {createApi} from './p2-adapter.mjs';
let calls=0;
const api=createApi(async()=>({handler:async(req,res)=>{calls++;let s='';for await(const b of req)s+=b;res.writeHead(200,{});res.end(JSON.stringify({url:req.url,body:s?JSON.parse(s):null}));}}));
async function invoke(query,method='GET',body,headers={}){const out={};const req={query,method,body,headers:{host:'qmswap.xyz','content-type':'application/json',...headers}};const res={setHeader(){},status(n){out.status=n;return this;},json(x){out.data=x;return this;}};await api(req,res);return out;}
test('config routes to same P2 endpoint',async()=>assert.equal((await invoke({endpoint:'config'})).data.url,'/perpdex/api/config'));
test('price retains ETH market',async()=>assert.equal((await invoke({endpoint:'price',market:'1'})).data.url,'/perpdex/api/price?market=1'));
test('market quote retains JSON body',async()=>assert.deepEqual((await invoke({endpoint:'market-quote'},'POST',{qty:'1000'})).data.body,{qty:'1000'}));
test('reject stale legacy endpoint and wrong verb',async()=>{assert.equal((await invoke({endpoint:'orders'},'POST',{})).status,405);assert.equal((await invoke({endpoint:'book'},'POST',{})).status,405)});
test('reject malformed market and cross-origin',async()=>{assert.equal((await invoke({endpoint:'price',market:'2'})).status,400);assert.equal((await invoke({endpoint:'market-quote'},'POST',{},{origin:'https://other.example'})).status,403)});
test('reject large body',async()=>assert.equal((await invoke({endpoint:'market-quote'},'POST',{a:'x'.repeat(5000)})).status,413));