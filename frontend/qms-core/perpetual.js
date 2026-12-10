/* QMS_CONFIRMED_HISTORY_V1 */
import {createHistoryReader,historyDeployment} from './position-history.mjs';
const qmsHistoryReaders=new Map();
function appendConfirmedHistory(data,addr){
 const table=$('positions').closest('table');
 const heads=table.tHead?.rows[0]?.cells;
 if(heads?.[5])textIf(heads[5],'Mark / Close Price');
 if(heads?.[8])heads[8].title='Open: unrealized PnL. Closed: realized trading PnL before fees and funding.';
 let note=$('qmsConfirmedHistoryNote');
 if(!note){note=document.createElement('div');note.id='qmsConfirmedHistoryNote';note.style.cssText='font-size:12px;color:#94a3b8;padding:8px 0;';table.insertAdjacentElement('afterend',note);}
 if(String(cfg.clearing).toLowerCase()!==historyDeployment.address.toLowerCase()){textIf(note,'History is not configured for this deployment.');return;}
 let reader=qmsHistoryReaders.get(addr);
 if(!reader){reader=createHistoryReader({provider,contract:c,startBlock:historyDeployment.block,address:addr});qmsHistoryReaders.set(addr,reader);}
 void reader.load();
 for(const r of reader.rows()){
  const pnl=r.pnl===null?'—':cell(fmt(r.pnl,12),color(r.pnl>=0n));
  if(pnl instanceof Node)pnl.title='Realized trading PnL before fees and funding. Transaction: '+r.tx;
  const status=cell(r.status);status.title='Block '+r.block+' · '+r.tx;
  const row=[names[r.market],cell(r.buy?'Long':'Short',color(r.buy)),fmt(r.qty),'—',fmt(r.cost/r.qty),fmt(r.proceeds/r.qty),'—','—',pnl,'—',status,'—'];
  row.qmsKey='h:'+addr+':'+r.key;data.push(row);
 }
 textIf(note,reader.status());
}


function qmsToNum(v){
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function qmsFmt(v, d = 2){
  const n = Number(v);
  if(!Number.isFinite(n)) return '—';
  return n.toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: d
  });
}

function qmsFmtSigned(v, d = 2){
  const n = Number(v);
  if(!Number.isFinite(n)) return '—';
  return (n > 0 ? '+' : '') + n.toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: d
  });
}

function qmsNormalizePositions(raw){
  const list = Array.isArray(raw) ? raw : (raw?.positions || raw?.items || []);
  return list.map((p, idx) => {
    const isClosed = !!(p.closed || p.status === 'closed' || p.state === 'closed' || p.isClosed);
    const status = isClosed ? 'Closed' : 'Open';

    const entryPrice =
      p.entryPrice ?? p.entry ?? p.limitPrice ?? p.openPrice ?? p.price ?? null;

    const closePrice =
      p.closePrice ?? p.exitPrice ?? p.closedPrice ?? p.settlePrice ?? null;

    const markPrice =
      p.markPrice ?? p.mark ?? p.currentPrice ?? null;

    const shownPrice = isClosed ? closePrice : markPrice;

    const margin =
      p.margin ?? p.marginUsed ?? p.collateral ?? p.initialMargin ?? null;

    const realizedPnl =
      p.realizedPnl ?? p.closedPnl ?? p.pnlRealized ?? null;

    const unrealizedPnl =
      p.unrealizedPnl ?? p.pnl ?? p.openPnl ?? null;

    const pnl = isClosed ? realizedPnl : unrealizedPnl;

    const roe =
      p.roe ?? p.realizedRoe ?? p.unrealizedRoe ?? (
        (Number.isFinite(Number(pnl)) && Number.isFinite(Number(margin)) && Number(margin) !== 0)
          ? (Number(pnl) / Number(margin) * 100)
          : null
      );

    return {
      _idx: idx,
      raw: p,
      market: p.market || p.symbol || '—',
      side: p.side || '—',
      size: p.size ?? p.quantity ?? p.qty ?? '—',
      leverage: p.leverage ?? '—',
      entryPrice,
      markOrClosePrice: shownPrice,
      liqPrice: p.liqPrice ?? p.liquidationPrice ?? p.bankruptcyPrice ?? null,
      margin,
      pnl,
      roe,
      status,
      isClosed,
      closePrice,
      updatedAt: p.closedAt ?? p.updatedAt ?? p.timestamp ?? p.createdAt ?? 0
    };
  })
  .sort((a, b) => {
    if (a.isClosed !== b.isClosed) return a.isClosed ? 1 : -1; // open first
    return Number(b.updatedAt || 0) - Number(a.updatedAt || 0);
  });
}

function qmsRenderPositionRows(items){
  return items.map(p => {
    const sideClass = String(p.side).toLowerCase() === 'long' ? 'long' :
                      String(p.side).toLowerCase() === 'short' ? 'short' : '';
    const pnlClass = Number(p.pnl) > 0 ? 'profit' : Number(p.pnl) < 0 ? 'loss' : '';
    const statusText = p.status || (p.isClosed ? 'Closed' : 'Open');
    const actions = p.isClosed
      ? '<span class="muted">—</span>'
      : '<div class="qms-pos-actions"><button class="qms-close-pos" data-market="'+String(p.market)+'">Close Position</button><button class="qms-tpsl-pos" data-market="'+String(p.market)+'">TP/SL</button></div>';

    return `
      <tr class="${p.isClosed ? 'qms-row-closed' : 'qms-row-open'}">
        <td>${p.market}</td>
        <td class="${sideClass}">${p.side}</td>
        <td>${qmsFmt(p.size, 4)}</td>
        <td>${p.leverage === '—' ? '—' : qmsFmt(p.leverage, 2) + 'x'}</td>
        <td>${qmsFmt(p.entryPrice, 6)}</td>
        <td>${qmsFmt(p.markOrClosePrice, 6)}</td>
        <td>${qmsFmt(p.liqPrice, 6)}</td>
        <td>${qmsFmt(p.margin, 6)}</td>
        <td class="${pnlClass}">${qmsFmtSigned(p.pnl, 6)}</td>
        <td class="${pnlClass}">${Number.isFinite(Number(p.roe)) ? qmsFmtSigned(p.roe, 2) + '%' : '—'}</td>
        <td>${statusText}</td>
        <td>${actions}</td>
      </tr>
    `;
  }).join('');
}

import {mountHeader} from './header.js';
import {CHAIN_ID,getWalletProvider,readWallet} from './wallet.js';
import {Contract,JsonRpcProvider,formatUnits,formatEther,parseUnits, getAddress} from 'ethers';
import {NET_ABI,TOKEN_ABI} from '../../perpdex/shared/net-abi.js';
const $=id=>document.getElementById(id), U=1000000n, CASH=U*U, names=['BTC-USDT','ETH-USDT'];
mountHeader('perpetual');
const form=$('order'), fields=form.elements, market=()=>Number($('market').value);
let cfg,provider,c,token,signer,who,book,reading=false,busy=false,ready=false;
const fmt=(v,d=6)=>Number(formatUnits(BigInt(v),d)).toLocaleString('en-US',{maximumFractionDigits:6});
const units=s=>{s=String(s).trim().replace(',','.');if(!/^\d+(\.\d{1,6})?$/.test(s))throw Error('Enter a positive number with up to 6 decimal places');const n=parseUnits(s,6);if(n<=0n)throw Error('Amount must be greater than zero');return n;};
const abs=n=>n<0n?-n:n;
function say(s,error=false){$('message').textContent=s;$('message').className=error?'warn':'';}
const api=async(p,data)=>{const r=await fetch('/perpdex/api/'+p,{cache:'no-store',signal:AbortSignal.timeout(12000),...(data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})});const o=await r.json();if(!r.ok)throw Error(o.error||'API unavailable');return o;};
const pendingKey=()=>`qms-net-live:${cfg.clearing}:${who}`;
async function requireSigner(addr=who){if(!ready||!addr||addr!==who)throw Error('Connect your QMS Testnet wallet');const w=await readWallet();if(!w.signer||w.chainId!==CHAIN_ID||getAddress(w.account)!==addr||addr!==who)throw Error('Wallet or network changed');return w.signer;}
async function send(fn,label,addr=who){const s=await requireSigner(addr);const key=`qms-net-live:${cfg.clearing}:${addr}`;const previous=localStorage.getItem(key);if(previous){const receipt=await provider.getTransactionReceipt(previous);if(!receipt)throw Error('Previous transaction is pending: '+previous);localStorage.removeItem(key);}const tx=await fn(c.connect(s),token.connect(s));localStorage.setItem(key,tx.hash);say('Confirming: '+tx.hash);let r;try{r=await tx.wait(1,120000);}catch(e){if(e.code==='TRANSACTION_REPLACED'&&e.receipt){r=e.receipt;if(e.cancelled){localStorage.removeItem(key);throw Error('Transaction canceled in wallet');}}else if(e.receipt)r=e.receipt;else throw Error('Awaiting confirmation: '+tx.hash);}if(!r)throw Error('Awaiting confirmation: '+tx.hash);localStorage.removeItem(key);if(r.status!==1)throw Error('Transaction failed');say(label);}
let walletVersion=0,executionEscrow=0n;
async function wallet(prompt=false){const ver=++walletVersion;who=undefined;signer=undefined;const panel=$('qmsProtection');if(panel){panel.hidden=true;panel.replaceChildren();}rows('positions',[],12);if($('qmsConfirmedHistoryNote'))$('qmsConfirmedHistoryNote').remove();$('walletBalance').textContent=$('available').textContent='—';if($('netRefund'))$('netRefund').hidden=true;try{const w=await readWallet({prompt});if(ver!==walletVersion)return;$('connect').textContent=w.account?w.account.slice(0,6)+'…'+w.account.slice(-4):'Connect Wallet';$('network').textContent=w.chainId!==null&&w.chainId!==CHAIN_ID?'Wrong network · QMS required':'QMS Testnet';if(w.signer&&w.chainId===CHAIN_ID){who=getAddress(w.account);signer=w.signer;}}catch(e){say(e.message,true);}void refresh();}
async function getEscrow(){const price=BigInt(await provider.send('eth_gasPrice',[]));const n=(price*1500000n*125n+99n)/100n;return n>0n&&n<=10000000000000000n?n:0n;}
function action(fn){return async e=>{e?.preventDefault();if(busy||!ready)return;busy=true;try{await fn(e);}catch(err){say(err.reason||err.shortMessage||err.message,true);}finally{busy=false;void refresh();}};}
function button(t,fn){const b=document.createElement('button');b.type='button';b.textContent=t;b.onclick=action(fn);return b;}
function cell(t,color){const el=document.createElement('span');el.textContent=t;if(color)el.style.color=color;return el;}
const color=b=>b?'#0ecb81':'#f6465d';
/* QMS_STABLE_PNL_V1 */
// A valid trade sample must satisfy backend and contract validation as well.
// The reuse adapter permits up to 45 seconds of wall-clock age.
function fresh(f,now=Date.now()/1000){try{const age=now-Number(f?.observed);return !!f?.fresh&&BigInt(f.mark)>0n&&Number.isFinite(age)&&age>=-3&&age<=45;}catch{return false;}}
const displayPrices=[null,null],priceHealthy=[false,false];
function rememberPrice(m,f,healthy){try{const observed=Number(f?.observed),mark=BigInt(f?.mark);if(mark<=0n||!Number.isSafeInteger(observed)||observed<=0||observed>Date.now()/1000+3)return false;const old=displayPrices[m];if(old&&(observed<old.observed||(observed===old.observed&&!healthy)))return false;displayPrices[m]={mark,observed,fresh:!!healthy};priceHealthy[m]=!!healthy;return true;}catch{return false;}}
function displayPrice(m){const f=displayPrices[m];return f?{...f,live:priceHealthy[m]&&fresh(f)}:null;}
function tradePrice(m){const f=displayPrices[m];return f&&priceHealthy[m]&&fresh(f)?f:null;}
function markText(f){return f?fmt(f.mark)+(f.live?'':' (stale)'):'—';}
function calcPosition(p,mark){const pnl=p.size>0n?p.size*mark-p.cost:p.cost+p.size*mark;return {pnl,roe:p.margin>0n?(Number(pnl*10000n/p.margin)/100).toFixed(2)+'%':'—'};}
function priceTitle(f){return f?'Price observed at '+new Date(f.observed*1000).toLocaleString()+(f.live?'':' — last known price; estimated PnL only; not valid for execution'):'';}
function textIf(el,value){if(el&&el.textContent!==value)el.textContent=value;}
function paintMarketPrice(){const m=market(),f=displayPrice(m);for(const id of ['mark','index']){const el=$(id);if(el){textIf(el,markText(f));el.title=priceTitle(f);}}if($('fresh'))textIf($('fresh'),f?.live?'Live':f?'Last price':'Price unavailable');estimate();}
function paintPositionPrices(){for(const tr of $('positions')?.rows||[]){const p=tr.qmsPosition;if(!p)continue;const f=displayPrice(p.market);const a=tr.cells[5],b=tr.cells[8],d=tr.cells[9];if(!a||!b||!d)continue;textIf(a,markText(f));a.title=b.title=d.title=priceTitle(f);if(!f){textIf(b,'—');textIf(d,'—');continue;}const v=calcPosition(p,f.mark);let span=b.firstElementChild;if(!span){span=cell('',color(v.pnl>=0n));b.replaceChildren(span);}textIf(span,fmt(v.pnl,12));span.style.color=color(v.pnl>=0n);textIf(d,v.roe);}}
let priceReading=false;
async function pollPrices(){if(!ready||priceReading)return;priceReading=true;try{await Promise.all([0,1].map(async m=>{try{const f=await api('price?market='+m);if(!fresh(f)){priceHealthy[m]=false;return;}if(!rememberPrice(m,f,true)&&!fresh(displayPrices[m]))priceHealthy[m]=false;}catch{priceHealthy[m]=false;}finally{paintMarketPrice();paintPositionPrices();}}));}finally{priceReading=false;}}
async function seedAcceptedPrice(m){if(displayPrices[m])return;try{const [mark,observed]=await Promise.all([c.lastMark(m),c.lastObserved(m)]);if(!displayPrices[m])rememberPrice(m,{mark,observed},false);}catch{}}

function rows(id,values,columns){
 const t=$(id);if(!t)return;
 const old=new Map([...t.rows].map(r=>[r.dataset.qmsKey,r]));
 const list=values.length?values:[Object.assign(['—'],{qmsKey:'empty'})];
 for(let i=0;i<list.length;i++){
  const row=list[i],key=row.qmsKey||'row:'+i;let tr=old.get(key);
  if(!tr){tr=document.createElement('tr');tr.dataset.qmsKey=key;}
  old.delete(key);tr.qmsPosition=row.qmsPosition||null;
  if(t.rows[i]!==tr)t.insertBefore(tr,t.rows[i]||null);
  while(tr.cells.length>row.length)tr.deleteCell(-1);
  for(let j=0;j<row.length;j++){const v=row[j],td=tr.cells[j]||tr.insertCell();td.colSpan=values.length?1:columns;
   if(v instanceof Node){if(td.childNodes.length!==1||td.firstElementChild?.outerHTML!==v.outerHTML)td.replaceChildren(v);}
   else textIf(td,String(v));
  }
 }
 for(const tr of old.values())tr.remove();
 // Remove unkeyed markup from the initial HTML without touching live rows.
 for(const tr of [...t.rows])if(!tr.dataset.qmsKey)tr.remove();
}
function estimate(){try{const mode=form.dataset.orderMode==='market',f=tradePrice(market()),p=mode?(fresh(f)?BigInt(f.mark):0n):units(fields.price.value),q=units(fields.size.value),l=BigInt(fields.leverage.value);if(!p||l<1n||l>100n)throw Error();const n=q*p;const margin=(n+l-1n)/l;$('estimate').textContent='Estimated margin '+fmt(margin,12)+' | Maximum fee '+fmt((n*5n+9999n)/10000n,12)+' tUSDC'+(!mode?' | QMS execution fee '+(executionEscrow?formatEther(executionEscrow):'unavailable'):'');}catch{$('estimate').textContent='Enter order details; market price is unavailable.';}}
async function marketOrder(m,buy,q,lev,ro){const addr=who;await requireSigner(addr);const f=await api('price?market='+m);if(!fresh(f))throw Error('Market price unavailable');const mark=BigInt(f.mark),limit=buy?(mark*10050n+9999n)/10000n:mark*9950n/10000n;const r=await api('market-quote',{trader:addr,market:m,buy,reduceOnly:ro,leverage:lev,qty:String(q),limit:String(limit)});if(r.status!=='ready')throw Error('Insufficient liquidity for a full fill. No transaction submitted.');const z=r.request;if(getAddress(z.trader)!==addr||Number(z.market)!==m||z.buy!==buy||z.reduceOnly!==ro||Number(z.leverage)!==lev||BigInt(z.qty)!==q||BigInt(z.limit)!==limit||BigInt(z.orderId)!==0n||r.fills.reduce((n,x)=>n+BigInt(x.qty),0n)!==q||r.fills.some(x=>buy?BigInt(x.price)>limit:BigInt(x.price)<limit))throw Error('Quote does not match the order');await send(async x=>{await x.execute.staticCall(z,r.fills,r.signature,r.mmSignature);return x.execute(z,r.fills,r.signature,r.mmSignature);},ro?'Position reduced/closed':'Market order filled',addr);}
function renderBook(){const m=market(),f=book?.markets?.[m];const fund=$('qmsFunding');if(fund){const r=f?.funding;fund.textContent=r&&fresh(f)?'Estimated funding (1h): '+(Number(r.rate)/10000).toFixed(4)+'% | Last rate: '+(Number(r.lastRate)/10000).toFixed(4)+'% | Next: '+new Date(Number(r.nextHour)*1000).toLocaleTimeString():'Funding (1h): —';}if(fresh(f))rememberPrice(m,f,true);paintMarketPrice();const live=fresh(f)?[...(book.orders||[]).filter(o=>Number(o.market)===m).map(o=>({buy:o.buy,price:BigInt(o.limit),q:BigInt(o.remaining)})),...(book.levels||[]).filter(o=>Number(o.market)===m).map(o=>({buy:o.buy,price:BigInt(o.price),q:BigInt(o.remaining)}))]:[];const levels=new Map();for(const r of live){const k=r.buy+':'+r.price;const x=levels.get(k);if(x)x.q+=r.q;else levels.set(k,{...r});}const sort=(a,b)=>a.price<b.price?-1:a.price>b.price?1:0;const all=[...[...levels.values()].filter(r=>!r.buy).sort(sort).slice(0,10).reverse(),...[...levels.values()].filter(r=>r.buy).sort((a,b)=>-sort(a,b)).slice(0,10)];rows('book',all.map(x=>[cell(fmt(x.price),color(x.buy)),fmt(x.q),x.buy?'Buy':'Sell']),3);if($('block'))$('block').textContent=fresh(f)?'Live · MM + Limit':'Price unavailable';estimate();}
async function account(){const addr=who;if(!addr)return;const [bal,free,credit,...p]=await Promise.all([token.balanceOf(addr),c.available(addr),c.executionCredit(addr),c.positions(addr,0),c.positions(addr,1)]);const data=[];for(let m=0;m<2;m++){const x=p[m];if(x.size===0n)continue;await seedAcceptedPrice(m);const buy=x.size>0n,sz=abs(x.size),entry=x.cost/sz,f=displayPrice(m),mark=f?.mark||0n,pnl=mark?calcPosition(x,mark).pnl:0n;const liq=buy?(x.cost>x.margin?(x.cost-x.margin)*10000n/(sz*9945n):0n):(x.cost+x.margin)*10000n/(sz*10055n);const r=f?.live?await c.liquidationState(addr,m,mark).catch(()=>null):null;const t=await c.protections(addr,m);data.push([names[m],cell(buy?'Long':'Short',color(buy)),fmt(sz),x.margin>0n?(Number(x.cost*100n/x.margin)/100).toFixed(2)+'x':'—',fmt(entry),markText(f),fmt(liq),fmt(x.margin,12),mark?cell(fmt(pnl,12),color(pnl>=0n)):'—',mark?calcPosition(x,mark).roe:'—',r?.unsafe?'Pending liquidation':'Open',positionActions(addr,m,t)]);Object.assign(data.at(-1),{qmsKey:'p:'+addr+':'+m,qmsPosition:{market:m,size:x.size,cost:x.cost,margin:x.margin}});}
 const ids=(await Promise.all([c.activeOrders(0),c.activeOrders(1)])).flat();const os=await Promise.all(ids.map(id=>c.orders(id).then(o=>({id,o}))));for(const {id,o} of os){if(getAddress(o.trader)!==addr||o.remaining===0n)continue;const m=Number(o.market);data.push([names[m],cell(o.buy?'Long':'Short',color(o.buy)),fmt(o.remaining),String(o.leverage)+'x',fmt(o.limit),'—','—',fmt(o.reserved,12),'—','—',Date.now()/1000>Number(o.expiry)?'Expired':'Pending limit',button('Cancel',()=>send(x=>x.cancelLimit(id),'Order canceled',addr))]);data.at(-1).qmsKey='o:'+addr+':'+id;}
 if(addr!==who)return;$('walletBalance').textContent=fmt(bal);$('available').textContent=fmt(free,12);const refund=$('netRefund');refund.hidden=credit===0n;refund.textContent='Claim refund: '+formatEther(credit)+' QMS';appendConfirmedHistory(data,addr);rows('positions',data,12);paintMarketPrice();paintPositionPrices();}
async function refresh(){if(!ready||reading||busy)return;reading=true;try{
 const results=await Promise.allSettled([
  (async()=>{book=await api('book');renderBook();const k=book.keeper?.status;const label=['insolvency','mm-risk','error','halted','keeper gas low'].includes(k)?'QMS Testnet — automated execution paused: '+k:'';textIf($('perpServiceStatus'),label);})(),
  (async()=>{try{executionEscrow=await getEscrow();}catch{}estimate();})(),
  account()
 ]);
 // Keep existing rows and prices on transient RPC/HTTP failure; user-action errors remain visible.
 for(const result of results)if(result.status==='rejected')console.warn('QMS refresh:',result.reason?.shortMessage||result.reason?.message);
 }finally{reading=false;}}

function positionActions(addr,m,t){
 const wrap=document.createElement('div');wrap.style.cssText='display:flex;gap:6px;flex-wrap:wrap;align-items:center;justify-content:center';
 wrap.append(button('Close Position',async()=>{await requireSigner(addr);const current=await c.positions(addr,m);if(current.size===0n)throw Error('Position already closed');await marketOrder(m,current.size<0n,abs(current.size),1,true);}),button('TP/SL',()=>openProtection(addr,m)));
 if(t.tp||t.sl){const hint=document.createElement('small');hint.style.cssText='display:block;width:100%;color:#91a1b6';hint.textContent='TP: '+(t.tp?fmt(t.tp):'—')+' / SL: '+(t.sl?fmt(t.sl):'—');wrap.append(hint);}return wrap;
}
async function openProtection(addr,m){await requireSigner(addr);const [p,t]=await Promise.all([c.positions(addr,m),c.protections(addr,m)]);if(!p.size)throw Error('Position already closed');const panel=$('qmsProtection');panel.replaceChildren();panel.hidden=false;
 const title=document.createElement('strong');title.textContent=names[m]+' · '+(p.size>0n?'Long':'Short')+' · TP/SL for entire position';panel.append(title);
 const grid=document.createElement('div');grid.style.cssText='display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin:10px 0';
 function field(name,val){const l=document.createElement('label');l.textContent=name;const input=document.createElement('input');input.type='text';input.inputMode='decimal';input.placeholder='Not set';input.value=val?formatUnits(val,6):'';input.style.cssText='display:block;width:100%;box-sizing:border-box;margin-top:5px';l.append(input);grid.append(l);return input;}
 const tp=field('Take profit (TP)',t.tp),sl=field('Stop loss (SL)',t.sl);panel.append(grid);
 const text=document.createElement('small');text.textContent='Triggered by mark price; market execution within 0.5% slippage, subject to liquidity and keeper availability. Estimated QMS execution fee: '+(executionEscrow?formatEther(executionEscrow):'unavailable')+'.';panel.append(text);
 const controls=document.createElement('div');controls.style.cssText='display:flex;flex-wrap:wrap;gap:8px;margin-top:10px';
 controls.append(button('Save TP/SL',async()=>{await requireSigner(addr);const current=await c.positions(addr,m);if(current.size===0n||(current.size>0n)!==(p.size>0n))throw Error('Position changed');const f=await api('price?market='+m);if(!fresh(f))throw Error('Market price unavailable');const mark=BigInt(f.mark),a=tp.value.trim()?units(tp.value):0n,b=sl.value.trim()?units(sl.value):0n;if(!a&&!b)throw Error('Enter TP or SL');if((a&&(current.size>0n?a<=mark:a>=mark))||(b&&(current.size>0n?b>=mark:b<=mark)))throw Error('TP/SL must be on the correct side of the mark price');const escrow=await getEscrow();if(!escrow)throw Error('Execution fee unavailable');await send(x=>x.setProtection(m,a,b,{value:escrow}),'TP/SL saved',addr);panel.hidden=true;}),button('Cancel TP/SL',async()=>{await send(x=>x.cancelProtection(m),'TP/SL canceled',addr);panel.hidden=true;}),button('Close',()=>{panel.hidden=true;}));panel.append(controls);panel.scrollIntoView({block:'nearest'});
}
function setupTradeExtras(table){
 const panel=document.createElement('div');panel.id='qmsLeverageSlider';panel.style.cssText='width:100%;grid-column:1/-1;padding:8px 0 12px;box-sizing:border-box';panel.innerHTML=`<div style="display:flex;justify-content:space-between;font-size:13px;color:#aab9ca"><span>Leverage</span><strong class="lev-value" style="color:#0ecb81">5x</strong></div><input type="range" min="1" max="100" step="1" aria-label="Leverage"><div style="display:flex;justify-content:space-between;font-size:12px;color:#91a1b6"><span>1x</span><span>25x</span><span>50x</span><span>75x</span><span>100x</span></div>`;
 const style=document.createElement('style');style.textContent='#qmsLeverageSlider input[type=range]{appearance:none!important;-webkit-appearance:none!important;display:block!important;width:100%!important;height:7px!important;min-height:7px!important;padding:0!important;margin:12px 0!important;border:0!important;border-radius:20px!important;box-shadow:none!important;cursor:pointer;background:linear-gradient(to right,#0ecb81 var(--lev-pct),#293548 var(--lev-pct))!important}#qmsLeverageSlider input[type=range]::-webkit-slider-thumb{appearance:none;width:17px;height:17px;background:#0ecb81;border:2px solid #d5ffed;border-radius:50%}#qmsProtection[hidden]{display:none!important}';document.head.append(style);
 $('estimate').before(panel);const slider=panel.querySelector('input'),input=fields.leverage,label=panel.querySelector('.lev-value');function paint(){slider.style.setProperty('--lev-pct',((Number(slider.value)-1)/99*100)+'%');label.textContent=slider.value+'x';}slider.value=String(Math.max(1,Math.min(100,Number(input.value)||5)));paint();slider.oninput=()=>{input.value=slider.value;paint();estimate();};input.addEventListener('input',()=>{const n=Number(input.value);if(Number.isInteger(n)&&n>=1&&n<=100){slider.value=String(n);paint();}});
 const funding=document.createElement('div');funding.id='qmsFunding';funding.style.cssText='color:#aab9ca;font-size:13px;margin-bottom:6px;grid-column:1/-1';funding.textContent='Funding (1h): —';$('estimate').before(funding);
 const editor=document.createElement('div');editor.id='qmsProtection';editor.hidden=true;editor.style.cssText='border:1px solid #293548;border-radius:8px;padding:12px;margin:12px 0';table.after(editor);
}
function setup(){const table=$('positions').closest('table');table.classList.add('qms-stable-positions');const fixed=document.createElement('style');fixed.textContent='.qms-stable-positions{width:100%;table-layout:fixed;min-width:1250px;border-collapse:collapse}.qms-stable-positions th,.qms-stable-positions td{white-space:nowrap;vertical-align:middle;font-variant-numeric:tabular-nums}.qms-stable-positions th:last-child,.qms-stable-positions td:last-child{text-align:center!important;width:210px}.qms-stable-positions td:last-child button{white-space:nowrap;flex:0 0 auto}.qms-stable-positions th:nth-child(5),.qms-stable-positions th:nth-child(7){width:12%}.qms-stable-positions th:nth-child(9),.qms-stable-positions th:nth-child(10){width:7%}';document.head.append(fixed);const header=table.tHead?.rows[0]||table.createTHead().insertRow();header.replaceChildren();for(const h of ['Market','Side','Size','Leverage','Entry / Limit Price','Mark','Liq. Price','Margin','PnL','ROE','Status','Actions']){const th=document.createElement('th');th.textContent=h;header.append(th);}const old=$('mine')?.closest('section');if(old&&old!==table.closest('section'))old.remove();table.closest('section')?.querySelectorAll('.hint').forEach(x=>x.remove());for(const id of ['older','newest','account','qmsV10Extras','qmsV10PendingToggle'])if($(id))$(id).hidden=true;const cash=$('cash');cash.append(button('Faucet',()=>send((_,t)=>t.faucet(),'tUSDC received')));const refund=button('Claim QMS refund',()=>send(x=>x.claimExecutionCredit(),'QMS refund claimed'));refund.id='netRefund';refund.hidden=true;cash.append(refund);setupTradeExtras(table);const style=document.createElement('style');style.textContent='#qmsV10Extras,#qmsV10PendingToggle,.qms-market-info{display:none!important} #perpServiceStatus{display:none!important} #message{position:static!important}';document.head.append(style);}
async function init(){for(const el of document.querySelectorAll('#order input,#order button,#cash input,#cash button'))el.disabled=true;$('connect').onclick=()=>void wallet(true);const injected=getWalletProvider();if(injected?.on)for(const e of ['accountsChanged','chainChanged','connect','disconnect'])injected.on(e,()=>void wallet());cfg=await api('config');if(cfg.version!=='net-p0'||cfg.local!==false||BigInt(cfg.chainId)!==CHAIN_ID)throw Error('QMS Testnet P1 backend required');provider=new JsonRpcProvider(cfg.rpc,19480,{cacheTimeout:-1});if(BigInt(await provider.send('eth_chainId',[]))!==CHAIN_ID)throw Error('Wrong QMS chain');c=new Contract(cfg.clearing,NET_ABI,provider);token=new Contract(cfg.collateral,TOKEN_ABI,provider);if(getAddress(await c.collateral())!==getAddress(cfg.collateral)||await token.decimals()!==6n)throw Error('Wrong QMS contract');setup();ready=true;for(const el of document.querySelectorAll('#order input,#order button,#cash input,#cash button'))el.disabled=false;$('market').onchange=()=>{fields.price.value='';renderBook();};form.oninput=estimate;$('cash').onsubmit=action(async e=>{const addr=who;await requireSigner(addr);const n=units($('cash').elements.amount.value);if(e.submitter?.value==='withdraw')await send(x=>x.withdraw(n),'tUSDC withdrawn',addr);else{if(await token.allowance(addr,cfg.clearing)<n)await send((_,t)=>t.approve(cfg.clearing,n),'Approval confirmed',addr);await send(x=>x.deposit(n),'tUSDC deposited',addr);}});form.onsubmit=action(async()=>{const addr=who;await requireSigner(addr);const m=market(),buy=fields.side.value==='buy',q=units(fields.size.value),lev=Number(fields.leverage.value),ro=false;if(!Number.isInteger(lev)||lev<1||lev>100)throw Error('Leverage must be 1–100x');if(form.dataset.orderMode==='market')return marketOrder(m,buy,q,lev,ro);const price=units(fields.price.value),b=await provider.getBlock('latest'),f=await api('price?market='+m);if(!fresh(f))throw Error('Market price unavailable');const maxMark=(BigInt(f.mark)*10050n+9999n)/10000n,cap=price>maxMark?price:maxMark;const escrow=await getEscrow();if(!escrow)throw Error('Execution fee exceeds 0.01 QMS; no order submitted');if(escrow!==executionEscrow){executionEscrow=escrow;estimate();}await send(x=>x.placeLimit(m,buy,ro,lev,q,price,cap,b.timestamp+86400,{value:escrow}),'Limit order placed; awaiting fill',addr);});await wallet();void pollPrices();setInterval(pollPrices,3000);setInterval(refresh,5000);void refresh();}
init().catch(e=>{$('perpServiceStatus').textContent='QMS Perpetual: '+(e.shortMessage||e.message);say(e.shortMessage||e.message,true);});


(function(){
  const id = 'qms-position-history-fix-style';
  if(!document.getElementById(id)){
    const s = document.createElement('style');
    s.id = id;
    s.textContent = `
      .qms-row-closed td{ opacity:.88; }
      .qms-row-closed td:nth-child(11){ color:#aab7c8; }
      .profit{ color:#0ecb81; }
      .loss{ color:#f6465d; }
      .long{ color:#0ecb81; }
      .short{ color:#f6465d; }
      .muted{ color:#94a3b8; }
    `;
    document.head.appendChild(s);
  }
})();

/* qmsBannerHideFix */
(function(){
  const sid = 'qms-banner-hide-fix';
  if(document.getElementById(sid)) return;
  const st = document.createElement('style');
  st.id = sid;
  st.textContent = `
    .qms-env-banner,
    .qms-market-banner,
    .qms-top-banner{
      display:none !important;
    }
    div[data-testid="env-banner"]{
      display:none !important;
    }
  `;
  document.head.appendChild(st);
})();

/* QMS_REFUND_COMPACT_UI */
(function(){
    const style = document.createElement('style');
    style.id = 'qms-refund-compact-style';
    style.textContent = `
        button.qms-refund-compact {
            grid-column: 1 / -1 !important;
            flex: 0 0 100% !important;
            width: 100% !important;
            max-width: none !important;
            min-width: 0 !important;
            height: auto !important;
            min-height: 0 !important;
            padding: 6px 0 !important;
            margin: 2px 0 0 !important;
            background: transparent !important;
            border: none !important;
            box-shadow: none !important;
            display: flex;
            align-items: center !important;
            justify-content: space-between !important;
            gap: 8px !important;
            font-size: 12px !important;
            font-weight: 400 !important;
            line-height: 1.5 !important;
            text-align: left !important;
        }
        .qms-refund-compact[hidden],
        .qms-refund-zero {
            display: none !important;
        }
        .qms-refund-amount {
            color: #94a3b8 !important;
        }
        .qms-refund-link {
            color: #f0b90b !important;
            font-weight: 600 !important;
        }
        .qms-refund-compact:hover .qms-refund-link {
            text-decoration: underline;
        }
    `;
    
    /* QMS_REFUND_FULL_WIDTH_V2 */
    style.textContent += `
      :has(> button.qms-refund-compact){
        display:grid!important;
        grid-template-columns:repeat(3,minmax(0,1fr))!important;
        gap:8px!important;
        width:100%!important;
        align-items:center!important;
      }

      button.qms-refund-compact{
        grid-column:1 / -1!important;
        width:100%!important;
        max-width:none!important;
        min-width:0!important;
        height:auto!important;
        min-height:0!important;
        display:flex!important;
        flex-direction:row!important;
        flex-wrap:nowrap!important;
        align-items:center!important;
        justify-content:space-between!important;
        background:transparent!important;
        border:0!important;
        box-shadow:none!important;
        padding:5px 0!important;
        margin:0!important;
      }

      button.qms-refund-compact .qms-refund-amount{
        display:block!important;
        width:auto!important;
        flex:1 1 auto!important;
        text-align:left!important;
        white-space:nowrap!important;
        font-size:12px!important;
        font-weight:400!important;
        color:#94a3b8!important;
      }

      button.qms-refund-compact .qms-refund-link{
        display:block!important;
        width:auto!important;
        flex:0 0 auto!important;
        margin-left:auto!important;
        text-align:right!important;
        white-space:nowrap!important;
        font-size:12px!important;
        font-weight:600!important;
        color:#f0b90b!important;
      }

      button.qms-refund-compact[hidden],
      button.qms-refund-compact.qms-refund-zero{
        display:none!important;
      }
    `;
document.head.appendChild(style);

    function update(button){
        const raw = button.textContent.trim();
        const m = raw.match(
            /^Claim\s+refund\s*:?\s*(\d+(?:\.\d+)?)\s*QMS$/i
        );

        if(!m) return;

        const exact = m[1];
        const positive = /[1-9]/.test(exact);
        const parts = exact.split('.');

        let shown = parts[0];
        const fraction = (parts[1] || '')
            .slice(0,8).replace(/0+$/,'');

        if(fraction) shown += '.' + fraction;

        if(positive && Number(shown) === 0){
            shown = '<0.00000001';
        }

        button.classList.add('qms-refund-compact');
        button.classList.toggle('qms-refund-zero', !positive);

        button.title = 'Claim refund: ' + exact + ' QMS';
        button.setAttribute('aria-label', button.title);

        const amount = document.createElement('span');
        amount.className = 'qms-refund-amount';
        amount.textContent = 'Refundable: ' + shown + ' QMS';

        const claim = document.createElement('span');
        claim.className = 'qms-refund-link';
        claim.textContent = 'Claim';

        button.replaceChildren(amount, claim);
    }

    function start(){
        document.querySelectorAll('button').forEach(update);

        const observer = new MutationObserver(records => {
            const buttons = new Set();

            for(const record of records){
                const el = record.target.nodeType === 1
                    ? record.target
                    : record.target.parentElement;

                const btn = el?.closest('button');
                if(btn) buttons.add(btn);

                for(const node of record.addedNodes){
                    if(node.nodeType !== 1) continue;
                    if(node.matches('button')) buttons.add(node);
                    node.querySelectorAll('button')
                        .forEach(b => buttons.add(b));
                }
            }

            buttons.forEach(update);
        });

        observer.observe(document.body,{
            childList:true,
            characterData:true,
            subtree:true
        });
    }

    if(document.readyState === 'loading'){
        document.addEventListener('DOMContentLoaded',start,{once:true});
    }else{
        start();
    }
})();