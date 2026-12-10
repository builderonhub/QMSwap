// Confirmed P2 on-chain close history. All values use the contract's integer units.
const abs=n=>n<0n?-n:n;
const empty=()=>({size:0n,cost:0n});
export function createReplay(){return {positions:[empty(),empty()],rows:new Map()};}
export function applyEvent(state,e){
 const m=Number(e.market);if(m!==0&&m!==1)throw Error('Invalid market in history');
 const p=state.positions[m];
 if(e.kind==='emergency'){
  if(p.size!==0n){const key=e.tx+':'+m+':emergency';state.rows.set(key,{key,market:m,buy:p.size>0n,qty:abs(p.size),cost:p.cost,proceeds:abs(p.size)*e.price,pnl:null,status:'Emergency settled',block:e.block,index:e.index,tx:e.tx});state.positions[m]=empty();}return;
 }
 const q=BigInt(e.qty),price=BigInt(e.price),buy=!!e.buy;
 if(q<=0n||price<=0n)throw Error('Invalid historical trade');
 let left=q;
 if(e.kind==='liquidation'&&(p.size===0n||abs(p.size)!==q||buy===(p.size>0n)))throw Error('Incomplete liquidation history');
 if(p.size!==0n&&(p.size>0n)!==buy){
  const old=abs(p.size),close=old<q?old:q,cost=close===old?p.cost:p.cost*close/old;
  const proceeds=close*price,pnl=p.size>0n?proceeds-cost:cost-proceeds;
  if(e.kind==='trade'&&pnl!==BigInt(e.realized))throw Error('Trade history does not reconcile with on-chain realized PnL');
  const side=p.size>0n,key=e.tx+':'+m+':'+(side?'long':'short');
  let r=state.rows.get(key);
  if(!r){r={key,market:m,buy:side,qty:0n,cost:0n,proceeds:0n,pnl:0n,status:'Reduced',block:e.block,index:e.index,tx:e.tx};state.rows.set(key,r);}
  r.qty+=close;r.cost+=cost;r.proceeds+=proceeds;r.pnl+=pnl;r.index=e.index;
  p.size+=buy?close:-close;p.cost-=cost;left-=close;
  r.status=e.kind==='liquidation'?'Liquidated':p.size===0n?'Closed':'Reduced';
 }else if(e.kind==='trade'&&BigInt(e.realized)!==0n)throw Error('Missing opening trade in history');
 if(left>0n){p.size+=buy?left:-left;p.cost+=left*price;}
}
export function sortedRows(s){return [...s.rows.values()].sort((a,b)=>b.block-a.block||b.index-a.index);}
export function createHistoryReader({provider,contract,startBlock,address}){
 const state=createReplay();let next=startBlock,reading=false,lastAttempt=0,status='Loading confirmed history...',span=1000;
 const me=address.toLowerCase();const topic='0x'+me.slice(2).padStart(64,'0');
 const iface=contract.interface;const trade=iface.getEvent('Trade').topicHash,liq=iface.getEvent('Liquidated').topicHash,em=iface.getEvent('EmergencySettlement').topicHash;
 async function page(from,to){
  const filters=[[trade,topic],[trade,null,topic],[liq,topic],[em]];
  const all=(await Promise.all(filters.map(topics=>provider.getLogs({address:contract.target,fromBlock:from,toBlock:to,topics})))).flat();
  const unique=new Map(all.map(l=>[l.transactionHash+':'+l.index,l]));
  return [...unique.values()].sort((a,b)=>a.blockNumber-b.blockNumber||a.index-b.index);
 }
 function decode(l,s){const d=iface.parseLog(l);if(!d)throw Error('Unknown history event');const a=d.args;const base={market:Number(a.market),block:l.blockNumber,index:l.index,tx:l.transactionHash};
  if(d.name==='Trade'){const taker=a.trader.toLowerCase()===me;return {...base,kind:'trade',buy:taker?a.buy:!a.buy,qty:a.qty,price:a.price,realized:taker?a.traderRealized:a.makerRealized};}
  if(d.name==='Liquidated')return {...base,kind:'liquidation',buy:s.positions[base.market].size<0n,qty:a.qty,price:a.mark};
  if(d.name==='EmergencySettlement')return {...base,kind:'emergency',price:a.mark};throw Error('Unexpected event');
 }
 async function load(){if(reading||Date.now()-lastAttempt<10000)return;reading=true;lastAttempt=Date.now();try{
  // Internal MM inventory changes during other accounts' liquidations are not fully logged as Trade.
  if((await contract.mm()).toLowerCase()===me){status='Internal MM history is not supported in this view.';return;}
  const tip=await provider.getBlockNumber()-1;
  for(let i=0;i<12&&next<=tip;i++){
   const end=Math.min(tip,next+span-1);let logs;
   try{logs=await page(next,end);}catch(err){if(span>64){span=Math.max(64,Math.floor(span/2));continue;}throw err;}
   // Commit each range only after successful decoding/reconciliation.
   const candidate={positions:state.positions.map(p=>({...p})),rows:new Map([...state.rows].map(([k,v])=>[k,{...v}]))};
   for(const l of logs)applyEvent(candidate,decode(l,candidate));
   state.positions=candidate.positions;state.rows=candidate.rows;next=end+1;
  }
  status=next>tip?'Confirmed history · PnL excludes fees and funding. Historical margin/ROE unavailable.':'Loading older confirmed trades...';
 }catch(e){status='History temporarily unavailable: '+(e.shortMessage||e.message||'RPC error');}finally{reading=false;}}
 return {load,rows:()=>sortedRows(state),status:()=>status};
}

export const historyDeployment={"address":"0x4Efc7c347453143B7061Ff31F982Ccd8C598b4EE","block":86530};
