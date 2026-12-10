import {createP2Runtime} from './p2-runtime.mjs';
import {createRiskKeeper} from '../perpdex/backend/net-risk-keeper.mjs';
import {createLedger,realGit} from './p2-ledger.mjs';
const r=await createP2Runtime({withKeeper:true});
try{
 const scope='19480:'+r.cfg.clearing+':'+r.executor.address;
 const budget=createLedger({git:realGit,scope,cap:50000000000000000n});
 const state=budget.status();
 if(!state.pending&&!state.halted&&await r.provider.getTransactionCount(r.executor.address,'pending')!==await r.provider.getTransactionCount(r.executor.address,'latest'))throw Error('Keeper already has pending transaction');
 const k=createRiskKeeper({...r,budget,features:true});
 const result=await k.tick();console.log('P2 Keeper:',result.status,result.kind||'');
 if(result.status==='submitted'){
  // receipt may arrive after job exits; persisted hash enables safe reconciliation next run
  try{const receipt=await r.provider.waitForTransaction(result.hash,1,60000);if(receipt)budget.confirmed(receipt);}catch{console.log('Receipt pending; next job reconciles.');}
 }
}finally{r.provider.destroy();}