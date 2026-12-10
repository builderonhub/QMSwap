import "./header.css";
const pages=[["perpetual","Perpetual","/"],["swap","Swap","/swap.html"],["portfolio","Portfolio","/portfolio.html"],["history","History","/history.html"]];
export function headerMarkup(page){
  const perp=page==="perpetual";
  return `<header class="qms-core-header" id="qmsCoreHeader"><a class="qms-core-brand" href="/"><strong>QMSwap</strong><small>PerpDEX</small></a><nav class="qms-core-nav" aria-label="Main navigation">${pages.map(([key,title,href])=>`<a href="${href}" class="${page===key?"active":""}" ${page===key?'aria-current="page"':""}>${title}</a>`).join("")}</nav><div class="qms-core-actions"><span class="qms-core-network" id="${perp?"network":"networkPill"}">QMS Testnet · Chain 19480</span><button class="qms-core-wallet" type="button" id="${perp?"connect":"connectBtn"}">Connect Wallet</button></div></header>`;
}
export function mountHeader(page){
  document.body.dataset.qmsPage=page;
  const mount=document.getElementById("qmsHeaderMount");
  if(!mount) throw Error("Header mount missing.");
  mount.outerHTML=headerMarkup(page);
}
