import { Contract, Wallet, JsonRpcProvider, FetchRequest, getAddress, keccak256 } from 'ethers';
import {NET_ABI,TOKEN_ABI} from '../perpdex/shared/net-abi.js';
import {createLiveFeed} from '../perpdex/backend/net-live-feed.mjs';
import {createNetHttp} from '../perpdex/backend/net-http.mjs';
export async function createP2Runtime({env=process.env,withKeeper=false,initial=false}={}) {
  const cfg=JSON.parse(String(env.QMS_P2_CONFIG||'').trim());
  if(cfg.chainId!==19480||new URL(cfg.publicRpc).protocol!=='https:')throw Error('P2 config or RPC invalid');
  for(const field of ['clearing','collateral','matcher','mm','keeper','treasury'])cfg[field]=getAddress(cfg[field]);
  if(new Set([cfg.matcher,cfg.mm,cfg.keeper,cfg.treasury]).size!==4)throw Error('P2 roles must be separate');
  const req=new FetchRequest(cfg.publicRpc);req.timeout=8000;
  const provider=new JsonRpcProvider(req,19480,{cacheTimeout:-1});
  try {
    const matcher=new Wallet(String(env.QMS_QUOTE_KEY||'').trim());
    const mm=new Wallet(String(env.QMS_QLP_KEY||'').trim());
    if(matcher.address!==cfg.matcher||mm.address!==cfg.mm)throw Error('P2 signing role mismatch');
    const executor=withKeeper?new Wallet(String(env.QMS_KEEPER_KEY||'').trim(),provider):null;
    if(executor&&executor.address!==cfg.keeper)throw Error('P2 keeper role mismatch');
    if(BigInt(await provider.send('eth_chainId',[]))!==19480n)throw Error('Wrong chain');
    const contract=new Contract(cfg.clearing,NET_ABI,provider),token=new Contract(cfg.collateral,TOKEN_ABI,provider);
    const [code,ma,mmAddr,tr,co,sym,dec,seed]=await Promise.all([provider.getCode(cfg.clearing),contract.matcher(),contract.mm(),contract.treasury(),contract.collateral(),token.symbol(),token.decimals(),contract.MM_SEED()]);
    if(code==='0x'||getAddress(ma)!==cfg.matcher||getAddress(mmAddr)!==cfg.mm||getAddress(tr)!==cfg.treasury||getAddress(co)!==cfg.collateral||sym!=='tUSDC'||dec!==6n||seed!==1000000n*10n**12n)throw Error('P2 on-chain identity mismatch');
    const hash=keccak256(code);
    if(!initial&&cfg.runtimeHash!==hash)throw Error('P2 runtime hash mismatch');
    cfg.runtimeHash=hash;
    const feed=createLiveFeed({provider,contract});
    const h=createNetHttp({contract,provider,matcher,mm,executor:cfg.keeper,feed,collateral:cfg.collateral,rpc:cfg.publicRpc,chainId:19480,features:true,keeperStatus:()=>({status:cfg.keeperMode==='github-actions'?'scheduled-unverified':'disabled',online:false})});
    const handler=h.server.listeners('request')[0];
    if(typeof handler!=='function')throw Error('P2 HTTP adapter unavailable');
    return {cfg,provider,contract,matcher,mm,executor,feed,service:h.service,handler};
  } catch(e) {provider.destroy();throw e;}
}