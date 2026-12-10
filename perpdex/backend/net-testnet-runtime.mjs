import fs from 'node:fs';
import path from 'node:path';
import {Contract,ContractFactory,JsonRpcProvider,Wallet,getAddress,getCreateAddress,keccak256,parseEther,formatEther} from 'ethers';
const state=process.env.QMS_EXCHANGE_STATE;
const read=f=>JSON.parse(fs.readFileSync(f,'utf8').replace(/^\uFEFF/,''));
const write=(f,o)=>{fs.writeFileSync(f+'.tmp',JSON.stringify(o,null,2));fs.renameSync(f+'.tmp',f);};
const old=read(path.join(state,'net-p1-config.json'));
const provider=new JsonRpcProvider(old.publicRpc,19480,{cacheTimeout:-1});
const matcher=new Wallet(process.env.QMS_QUOTE_KEY),mm=new Wallet(process.env.QMS_QLP_KEY),keeper=new Wallet(process.env.QMS_KEEPER_KEY,provider);
for(const key of ['QMS_QUOTE_KEY','QMS_QLP_KEY','QMS_KEEPER_KEY'])delete process.env[key];
const treasury=getAddress(old.treasury);
if(new Set([matcher.address,mm.address,keeper.address,treasury]).size!==4)throw Error('Role wallets must be separate');
const configFile=path.join(state,'net-p2-config.json');
const artifact=n=>read('perpdex/artifacts/contracts/QMSNetClearing.sol/'+n+'.json');
const a=artifact('QMSNetClearing'),ta=artifact('QMSNetTestUSDC');
async function verify(cfg){if(cfg.chainId!==19480||cfg.publicRpc!==old.publicRpc||getAddress(cfg.treasury)!==treasury||getAddress(cfg.matcher)!==matcher.address||getAddress(cfg.mm)!==mm.address||getAddress(cfg.keeper)!==keeper.address||cfg.bytecodeHash!==keccak256(a.bytecode))throw Error('P2 config mismatch');const c=new Contract(cfg.clearing,a.abi,provider),token=new Contract(cfg.collateral,ta.abi,provider);if(await c.matcher()!==matcher.address||await c.mm()!==mm.address||await c.treasury()!==treasury||getAddress(await c.collateral())!==getAddress(cfg.collateral)||await token.decimals()!==6n||await token.symbol()!=='tUSDC'||await c.MM_SEED()!==1000000n*10n**12n||await c.accountedCash()!==(await token.balanceOf(c.target))*1000000n||await provider.getBalance(c.target)<await c.nativeLiability())throw Error('P2 contract verification failed');return {c,token};}
async function verifyChain(){if(Number(old.chainId)!==19480||BigInt(await provider.send('eth_chainId',[]))!==19480n)throw Error('QMS chain 19480 required');}
import {createNetHttp} from './net-http.mjs';
import {createLiveFeed} from './net-live-feed.mjs';
import {createGasBudget,createRiskKeeper} from './net-risk-keeper.mjs';
let budget,server,feedTimer,timer,stopping=false,busy=false;
async function main(){await verifyChain();const cfg=read(configFile),{c:contract,token}=await verify(cfg);
 budget=createGasBudget({file:path.join(state,'net-p2-gas-'+cfg.clearing.toLowerCase()+'.json'),scope:'19480:'+cfg.clearing+':'+keeper.address,cap:parseEther('0.05'),maxGasPrice:parseEther('0.000000006666666666')});
 const collect=createLiveFeed({provider,contract});let updating=false;
 async function update(){if(updating||stopping)return;updating=true;try{const b=await provider.getBlock('latest');await Promise.all([0,1].map(m=>collect(m,b)));}catch(e){console.warn('Price background:',e.message);}finally{updating=false;}}
 const feed=(m,b)=>collect(m,b);
 let status={status:'starting'};const h=createNetHttp({contract,provider,matcher,mm,executor:keeper.address,feed,collateral:await token.getAddress(),rpc:cfg.publicRpc,chainId:19480,features:true,keeperStatus:()=>({status:status.status})});server=h.server;
 const k=createRiskKeeper({contract,provider,executor:keeper,matcher,mm,feed,service:h.service,budget,features:true});
 timer=setInterval(async()=>{if(busy||stopping)return;busy=true;try{const before=status.status;status=await k.tick();if(status.status!==before||status.status==='submitted')console.log('Keeper',status.status,status.hash||'');}catch(e){status={status:'error'};console.error('Keeper:',String(e.shortMessage||e.message).slice(0,180));}finally{busy=false;}},4000);
 await new Promise((res,rej)=>{server.once('error',rej);server.listen(5180,'127.0.0.1',res);});console.log('P2 QMS TESTNET API READY');
 void update();feedTimer=setInterval(update,3500);
 function stop(){if(stopping)return;stopping=true;clearInterval(timer);clearInterval(feedTimer);server.closeAllConnections();server.close();const finish=()=>{if(busy){setTimeout(finish,100);return;}budget.close();provider.destroy();process.exit(0);};finish();}process.on('SIGINT',stop);process.on('SIGTERM',stop);
}
main().catch(e=>{console.error(e.shortMessage||e.message);clearInterval(timer);clearInterval(feedTimer);server?.close();budget?.close();provider.destroy();process.exitCode=1;});
