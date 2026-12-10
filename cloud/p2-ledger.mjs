import {execFileSync} from 'node:child_process';
export function createLedger({git,scope,cap,maxGasPrice=6666666666n,maxGas=1500000n}){
 git('fetch','origin','refs/heads/qms-keeper-state');let head;
 head=git('rev-parse','FETCH_HEAD').trim();
 let state=JSON.parse(git('show',head+':keeper.json'));
 if(state.scope!==scope||state.cap!==String(cap)||BigInt(state.used)<0n||BigInt(state.used)>cap)throw Error('Gas ledger scope mismatch');
 function save(next){
  const blob=git('hash-object','-w','--stdin',{input:JSON.stringify(next)+'\n'}).trim();
  const cfgBlob=git('rev-parse',head+':vercel.json').trim();
  const tree=git('mktree',{input:`100644 blob ${blob}\tkeeper.json\n100644 blob ${cfgBlob}\tvercel.json\n`}).trim();
  const commit=git('commit-tree',tree,'-p',head,'-m','Update P2 keeper gas ledger').trim();
  git('push','origin',commit+':refs/heads/qms-keeper-state'); // no force; must succeed BEFORE signing/broadcast
  head=commit;state=next;
 }
 return {status:()=>({...state}),reserve(gas,price){if(state.halted||state.pending)throw Error('pending or halted keeper');if(gas<=0n||gas>maxGas||price<=0n||price>maxGasPrice)throw Error('gas ceiling');const cost=gas*price;if(BigInt(state.used)+cost>cap)throw Error('budget exhausted');save({...state,used:String(BigInt(state.used)+cost),pending:'uncertain'});return cost;},submitted(hash){if(state.pending!=='uncertain'||!/^0x[0-9a-fA-F]{64}$/.test(hash))throw Error('submission journal');save({...state,pending:hash});},confirmed(receipt){if(!state.pending||state.pending==='uncertain')throw Error('unknown transaction');save({...state,pending:null,halted:receipt.status!==1});}};
}
export function realGit(...args){const opts=typeof args.at(-1)==='object'?args.pop():{};return execFileSync('git',args,{...opts,encoding:'utf8',stdio:['pipe','pipe','pipe'],timeout:20000});}