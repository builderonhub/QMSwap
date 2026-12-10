const form = document.getElementById("order");
const cash = document.getElementById("cash");

function setup() {
  if (!form || !cash || form.dataset.v67==="1") return;

  const panel = form.closest("section");
  const cashPanel = cash.closest("section");
  const original = form.querySelector('button[type="submit"]');
  const buy = form.querySelector('input[name="side"][value="buy"]');
  const sell = form.querySelector('input[name="side"][value="sell"]');
  const price = form.elements.price;
  const priceLabel = price?.closest("label");

  if(!panel || !cashPanel || !original ||
     !buy || !sell || !priceLabel) {
    console.error("V6.7: Missing original controls.");
    return;
  }

  form.dataset.v67 = "1";
  form.dataset.orderMode = "limit";

  panel.classList.add("qms-binance-ticket");
  cashPanel.classList.add("qms-cash-top");

  // Move existing cash form, preserving its event handlers.
  panel.prepend(cashPanel);

  const title = [...panel.children].find(
    el=>el.tagName==="H2"
  );

  if(title) title.textContent="Open Position";

  panel.querySelectorAll(
    ".qms-order-topbar,.qms-order-info,.qms-quick-size"
  ).forEach(el=>el.remove());

  const tabs = document.createElement("div");
  tabs.className="qms-v67-tabs";
  tabs.innerHTML=`
    <button type="button" data-mode="limit" class="active">
      Limit
    </button>
    <button type="button" data-mode="market" disabled>
      Market
    </button>
  `;

  cashPanel.after(tabs);

  const marketInfo = document.createElement("div");
  marketInfo.className="qms-market-info";
  marketInfo.hidden=true;
  marketInfo.innerHTML=`
    <strong>Market (FOK)</strong>
    <p>Live price against Maker Pool. Full fill or reject.</p>
    <small>Maximum slippage: 0.5%. Your wallet pays gas.</small>
  `;
  priceLabel.after(marketInfo);

  original.hidden=true;
  original.classList.add("qms-original-submit");
  original.tabIndex=-1;

  const actions=document.createElement("div");
  actions.className="qms-dual-actions";

  const long=document.createElement("button");
  long.type="button";
  long.className="qms-open-long";
  long.textContent="Open Long";

  const short=document.createElement("button");
  short.type="button";
  short.className="qms-open-short";
  short.textContent="Open Short";

  actions.append(long,short);
  original.after(actions);

  const style=document.createElement("style");
  style.textContent=`
    #order .sides,
    #order .qms-original-submit {
      display:none!important;
    }

    #order [hidden],
    .qms-cash-top [hidden] {
      display:none!important;
    }

    .qms-cash-top {
      margin:0 0 16px!important;
      padding:12px!important;
      background:#101725!important;
      border-radius:9px!important;
      box-shadow:none!important;
      min-height:0!important;
    }

    .qms-cash-top .heading h2 {
      font-size:15px!important;
      margin:0!important;
    }

    .qms-cash-top .balances {
      display:grid!important;
      grid-template-columns:1fr 1fr;
      gap:10px!important;
      margin-top:12px;
    }

    .qms-cash-top .balances strong {
      display:block;
      margin-top:4px;
      font-size:16px;
      color:#eef4fb;
    }

    .qms-cash-top #cash {
      grid-column:1/-1;
      display:grid!important;
      grid-template-columns:1fr 1fr;
      gap:8px!important;
      width:100%;
    }

    .qms-cash-top #cash label {
      grid-column:1/-1;
    }

    .qms-cash-top #cash input {
      width:100%;
      height:42px!important;
      font-size:15px!important;
    }

    .qms-cash-top #cash button {
      padding:10px;
      font-weight:700;
      border-radius:7px;
      min-width:0;
    }

    #cash button[value="deposit"] {
      background:#f0b90b!important;
      color:#121820!important;
      border:0!important;
    }

    #cash button[value="withdraw"] {
      background:#283446!important;
      color:#eef4fb!important;
    }

    .qms-v67-tabs {
      display:flex;
      gap:24px;
      margin:10px 0 16px;
      border-bottom:1px solid #2b3546;
    }

    .qms-v67-tabs button {
      background:transparent!important;
      border:0!important;
      border-radius:0!important;
      padding:10px 4px;
      color:#a2afc0;
    }

    .qms-v67-tabs button.active {
      color:#f0b90b!important;
      border-bottom:2px solid #f0b90b!important;
    }

    .qms-market-info {
      padding:12px;
      background:#101725;
      border:1px solid #293648;
      border-radius:8px;
      margin-bottom:14px;
    }

    .qms-market-info p {
      margin:6px 0;
      font-size:13px;
    }

    .qms-market-info small {
      color:#a3afc1;
    }

    .qms-dual-actions {
      display:grid;
      grid-template-columns:1fr 1fr;
      gap:10px;
      margin-top:14px;
    }

    .qms-dual-actions button {
      width:100%;
      height:48px;
      border:0!important;
      border-radius:8px;
      font-size:17px;
      font-weight:750;
    }

    .qms-open-long {
      background:#0ecb81!important;
      color:#06271b!important;
    }

    .qms-open-short {
      background:#f6465d!important;
      color:white!important;
    }

    .qms-dual-actions button:disabled {
      opacity:.4;
      cursor:not-allowed;
    }
  `;

  // QMS_COMPACT_V103
style.textContent += `
    /* Compact margin panel */
    .qms-cash-top {
        padding:12px!important;
        margin-bottom:16px!important;
    }

    .qms-cash-top .heading #account {
        display:none!important;
    }

    .qms-cash-top #cash {
        display:grid!important;
        grid-template-columns:
            repeat(3,minmax(0,1fr))!important;
        gap:8px!important;
    }

    .qms-cash-top #cash > label {
        grid-column:1/-1!important;
    }

    .qms-cash-top #cash > button {
        grid-column:auto!important;
        width:100%!important;
        min-width:0!important;
        min-height:36px!important;
        height:36px!important;
        padding:6px 4px!important;
        font-size:13px!important;
        font-weight:650!important;
        border-radius:6px!important;
        box-sizing:border-box!important;
        margin:0!important;
    }

    #cash button[value="deposit"] {
        grid-column:1!important;
    }

    #cash button[value="withdraw"] {
        grid-column:2!important;
    }

    #cash #qmsV10Faucet {
        grid-column:3!important;
        background:#182231!important;
        border:1px solid #344154!important;
        color:#bac7d8!important;
    }

    #cash #qmsV10Faucet:hover:not(:disabled) {
        background:#2b394d!important;
        color:#fff!important;
    }

    /* Hide the large Market explanation box */
    .qms-binance-ticket .qms-market-info {
        display:none!important;
    }

    /* Keep status messages from covering the trade buttons */
    #message {
        position:static!important;
        bottom:auto!important;
        z-index:auto!important;
        margin:8px 0!important;
        font-size:12px!important;
        overflow-wrap:anywhere;
    }

    #message:empty {
        display:none!important;
    }

    #order #estimate {
        font-size:12px!important;
        line-height:1.65!important;
        overflow-wrap:anywhere;
    }
`;

document.head.append(style);

// Update testnet collateral labels.
const marginTitle = cashPanel.querySelector('.heading h2');
if (marginTitle) {
    marginTitle.textContent = 'tUSDC Margin';
}

const amountLabel = cash.elements.amount?.closest('label');
if (amountLabel) {
    const node = [...amountLabel.childNodes].find(
        n => n.nodeType === Node.TEXT_NODE && n.textContent.trim()
    );
    if (node) node.textContent = 'tUSDC Amount';
}

// Preserve information without a large description card.
tabs.querySelector('[data-mode="market"]').title =
    'Full fill or reject. Maximum slippage: 0.5%.';

tabs.querySelector('[data-mode="limit"]').title =
    'Limit price or better. Execute when eligible.';

// Place transaction messages below the order form.
const statusMessage = document.getElementById('message');
if (statusMessage) form.after(statusMessage);

  let pending=false;
  let explicit=false;
  let marketSupported=false;

  function updateMode(mode){
    if(pending) return;
    if(mode==="market" && !marketSupported) return;

    form.dataset.orderMode=mode;
    const marketMode=mode==="market";

    priceLabel.hidden=marketMode;
    price.required=!marketMode;
    marketInfo.hidden=!marketMode;

    tabs.querySelectorAll("button").forEach(b=>{
      b.classList.toggle("active",b.dataset.mode===mode);
    });

    form.dispatchEvent(new Event("input",{bubbles:true}));
  }

  tabs.querySelectorAll("button").forEach(b=>{
    b.onclick=()=>updateMode(b.dataset.mode);
  });

  function sync(){
    const unavailable=pending ||
      original.matches(":disabled") ||
      typeof form.onsubmit!=="function";

    long.disabled=unavailable;
    short.disabled=unavailable;

    tabs.querySelector('[data-mode="limit"]').disabled=pending;
    tabs.querySelector('[data-mode="market"]').disabled=
      pending || !marketSupported;
  }

  async function checkMarketSupport(){
    try{
      const r=await fetch("/perpdex/api/config",{
        cache:"no-store"
      });
      if(!r.ok) throw Error();
      const cfg=await r.json();

      marketSupported=cfg.chainId===19480 &&
        cfg.local===false && cfg.marketFok===true;
    }catch{
      marketSupported=false;
    }

    if(!marketSupported && !pending) updateMode("limit");
    if(marketSupported && !form.dataset.v10Default){form.dataset.v10Default="1";updateMode("market");}
    sync();
  }

  form.addEventListener("submit",e=>{
    if(!explicit){
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  },true);

  form.addEventListener("keydown",e=>{
    if(e.key==="Enter" &&
       e.target instanceof HTMLInputElement) {
      e.preventDefault();
    }
  });

  function submitSide(radio){
    if(pending || original.matches(":disabled")) return;

    if(form.dataset.orderMode==="market" &&
       !marketSupported) return;

    const handler=form.onsubmit;

    if(typeof handler!=="function" ||
       !form.reportValidity()) return;

    pending=true;
    radio.checked=true;
    sync();

    let submitted=false;

    const wrapped=async function(e){
      submitted=true;
      try{
        await handler.call(form,e);
      }finally{
        if(form.onsubmit===wrapped) form.onsubmit=handler;
        pending=false;
        sync();
      }
    };

    form.onsubmit=wrapped;
    explicit=true;

    try{
      form.requestSubmit(original);
    }finally{
      explicit=false;

      if(!submitted){
        form.onsubmit=handler;
        pending=false;
        sync();
      }
    }
  }

  long.onclick=()=>submitSide(buy);
  short.onclick=()=>submitSide(sell);

  setInterval(sync,500);
  setInterval(checkMarketSupport,10000);

  updateMode("limit");
  sync();
  void checkMarketSupport();
}

setup();

// QMS_LAYOUT_V104
(function compactExchangeLayout() {
    const style = document.createElement('style');

    style.textContent = `
        #qmsV10PendingPanel[hidden] {
            display:none!important;
        }

        #qmsV10Extras {
            display:grid!important;
            gap:8px!important;
            margin-top:12px!important;
            padding:10px!important;
            font-size:12px!important;
            min-width:0!important;
        }

        #qmsV10Extras details {
            padding:4px 8px!important;
            border-radius:6px!important;
        }

        #qmsV10Extras summary {
            color:#94a3b8!important;
            font-size:12px!important;
        }

        #qmsV10PendingToggle {
            width:auto!important;
            min-height:30px!important;
            padding:5px 14px!important;
            font-size:12px!important;
            margin:0 0 10px!important;
            border-radius:6px!important;
        }
    `;

    document.head.append(style);

    function applyLayout() {
        const positions = document.getElementById(
            'positions'
        )?.closest('section');

        const pending = document.getElementById(
            'mine'
        )?.closest('section');

        if (positions && pending &&
            positions !== pending &&
            !pending.contains(positions) &&
            !positions.contains(pending)) {

            if (!pending.dataset.compactV104) {
                pending.dataset.compactV104 = '1';
                pending.id = 'qmsV10PendingPanel';
                pending.hidden = true;

                const toggle = document.createElement(
                    'button'
                );

                toggle.id = 'qmsV10PendingToggle';
                toggle.type = 'button';
                toggle.textContent = 'L\u1ec7nh ch\u1edd';
                toggle.setAttribute(
                    'aria-expanded','false'
                );

                toggle.onclick = () => {
                    pending.hidden = !pending.hidden;

                    toggle.setAttribute(
                        'aria-expanded',
                        String(!pending.hidden)
                    );
                };

                const table = positions.querySelector('table');

                if (table) {
                    table.before(toggle);
                } else {
                    positions.prepend(toggle);
                }

                positions.after(pending);
            }
        }

        const extras = document.getElementById(
            'qmsV10Extras'
        );

        if (extras && positions &&
            !extras.dataset.compactV104) {

            extras.dataset.compactV104 = '1';

            if (pending && pending !== positions) {
                pending.after(extras);
            } else {
                positions.after(extras);
            }

            const titles = [
                'Th\u00f4ng tin s\u00e0n v\u00e0 doanh thu',
                'Thu h\u1ed3i Margin stale'
            ];

            extras.querySelectorAll('details')
                .forEach((detail,i) => {
                    detail.open = false;

                    const summary = detail.querySelector(
                        'summary'
                    );

                    if (summary && titles[i]) {
                        summary.textContent = titles[i];
                    }
                });
        }
    }

    new MutationObserver(applyLayout).observe(
        document.body,
        {childList:true,subtree:true}
    );

    applyLayout();
})();

// QMS_REMOVE_LEGACY_V112
{
    function removeLegacyRecovery() {
        const extras = document.getElementById('qmsV10Extras');

        if (!extras) return;

        extras.querySelectorAll('details').forEach(detail => {
            const title = detail.querySelector('summary')
                ?.textContent || '';

            if (/legacy|thu h\u1ed3i/i.test(title)) {
                detail.remove();
            }
        });
    }

    new MutationObserver(removeLegacyRecovery).observe(
        document.body,
        {childList:true, subtree:true}
    );

    removeLegacyRecovery();
}

// QMS_REMOVE_ADMIN_V113
{
    function removeAdminPanels() {
        document.getElementById('qmsV10Extras')?.remove();
    }

    new MutationObserver(removeAdminPanels).observe(
        document.body,
        {childList:true,subtree:true}
    );

    removeAdminPanels();
}

// QMS_COMPACT_ESTIMATE_V123
{
    const el = document.getElementById('estimate');

    if (el) {
        function compactEstimate() {
            const original = el.textContent;
            const parts = original.split('|');

            if (parts.length < 3) return;

            const compact = parts.filter(p =>
                /Margin|Fee/i.test(p) &&
                !/\u1ee9ng tr\u01b0\u1edbc/i.test(p)
            ).map(p => p.trim()).join(' | ');

            if (compact && compact !== original) {
                el.title = original;
                el.textContent = compact;
            }
        }

        new MutationObserver(compactEstimate).observe(el, {
            childList: true,
            characterData: true,
            subtree: true
        });

        compactEstimate();
    }
}