const $ = id => document.getElementById(id);
const canvas = $("qmsCandleCanvas");
const ctx = canvas.getContext("2d");
const market = $("market");

let interval = "1h";
let candles = [];
let requestVersion = 0;
let controller;
let hover = -1;
let loading = false;

const fmt = n => Number(n).toLocaleString("en-US",{
    minimumFractionDigits:2,
    maximumFractionDigits:2
});

function symbol() {
    return market.value === "1" ? "ETHUSDT" : "BTCUSDT";
}

function draw() {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;

    if(w < 100 || h < 100) return;

    const dpr = window.devicePixelRatio || 1;

    canvas.width = Math.round(w*dpr);
    canvas.height = Math.round(h*dpr);

    ctx.setTransform(dpr,0,0,dpr,0,0);
    ctx.clearRect(0,0,w,h);

    ctx.fillStyle = "#101521";
    ctx.fillRect(0,0,w,h);

    if(!candles.length) {
        ctx.fillStyle = "#91a1b6";
        ctx.font = "13px Segoe UI";
        ctx.textAlign = "center";

        ctx.fillText(
            loading ? "Loading market data..." : "No market data",
            w/2,h/2
        );

        return;
    }

    const left = 10;
    const right = w-86;
    const top = 16;
    const bottom = h-88;
    const volumeBottom = h-28;
    const volumeTop = bottom+12;

    const highest = Math.max(...candles.map(c=>c.high));
    const lowest = Math.min(...candles.map(c=>c.low));
    const padding = Math.max(
        (highest-lowest)*0.08,
        highest*0.0001
    );

    const max = highest+padding;
    const min = lowest-padding;

    const y = p => top+(max-p)/(max-min)*(bottom-top);
    const step = (right-left)/candles.length;
    const candleWidth = Math.max(1,step*0.72);
    const x = i => left+(i+0.5)*step;

    const maxVolume = Math.max(
        1,...candles.map(c=>c.volume)
    );

    ctx.font = "11px Segoe UI";
    ctx.textAlign = "left";

    for(let i=0;i<=5;i++){
        const yy = top+(bottom-top)*i/5;
        const price = max-(max-min)*i/5;

        ctx.strokeStyle = "#283244";
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        ctx.moveTo(left,yy);
        ctx.lineTo(right,yy);
        ctx.stroke();

        ctx.fillStyle = "#91a1b6";
        ctx.fillText(fmt(price),right+8,yy+4);
    }

    candles.forEach((c,i)=>{
        const color = c.close >= c.open
            ? "#35c99b" : "#f06478";

        ctx.strokeStyle = color;
        ctx.fillStyle = color;
        ctx.lineWidth = 1;

        ctx.beginPath();
        ctx.moveTo(x(i),y(c.high));
        ctx.lineTo(x(i),y(c.low));
        ctx.stroke();

        const bodyTop = Math.min(y(c.open),y(c.close));
        const bodyHeight = Math.max(
            1.5,Math.abs(y(c.open)-y(c.close))
        );

        ctx.fillRect(
            x(i)-candleWidth/2,
            bodyTop,
            candleWidth,
            bodyHeight
        );

        const vh = c.volume/maxVolume *
            (volumeBottom-volumeTop);

        ctx.globalAlpha = 0.38;
        ctx.fillRect(
            x(i)-candleWidth/2,
            volumeBottom-vh,
            candleWidth,
            vh
        );
        ctx.globalAlpha = 1;
    });

    for(let i=0;i<5;i++){
        const index = Math.round(
            i*(candles.length-1)/4
        );

        const date = new Date(candles[index].time);

        const label = ["1m","5m","15m"].includes(interval)
            ? date.toLocaleTimeString("en-US",{
                hour:"2-digit",minute:"2-digit"
              })
            : date.toLocaleDateString("en-US",{
                day:"2-digit",month:"2-digit"
              })+" "+date.toLocaleTimeString("en-US",{
                hour:"2-digit",minute:"2-digit"
              });

        ctx.textAlign = i===0 ? "left" :
            i===4 ? "right" : "center";

        ctx.fillStyle = "#91a1b6";
        ctx.fillText(label,x(index),h-8);
    }

    const last = candles.at(-1);
    const yy = y(last.close);

    ctx.strokeStyle = "#35c99b";
    ctx.setLineDash([4,4]);
    ctx.beginPath();
    ctx.moveTo(left,yy);
    ctx.lineTo(right,yy);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = "#35c99b";
    ctx.fillRect(right,yy-10,86,20);

    ctx.fillStyle = "#10271f";
    ctx.textAlign = "center";
    ctx.fillText(fmt(last.close),right+43,yy+4);

    if(hover >= 0 && hover < candles.length){
        ctx.strokeStyle = "#8192aa";
        ctx.setLineDash([3,4]);

        ctx.beginPath();
        ctx.moveTo(x(hover),top);
        ctx.lineTo(x(hover),volumeBottom);
        ctx.stroke();

        ctx.setLineDash([]);
    }

    const c = candles[hover] || last;

    $("qmsChartOHLC").textContent =
        "O "+fmt(c.open)+"    H "+fmt(c.high)+
        "    L "+fmt(c.low)+"    C "+fmt(c.close);
}

async function loadChart(reset=false) {
    if(loading && !reset) return;

    const version = ++requestVersion;
    const selectedSymbol = symbol();
    const selectedInterval = interval;

    controller?.abort();
    controller = new AbortController();

    if(reset){
        candles = [];
        hover = -1;
        $("qmsChartPrice").textContent = "—";
        $("qmsChartOHLC").textContent = "—";
    }

    loading = true;

    $("qmsChartSymbol").textContent =
        selectedSymbol === "BTCUSDT"
        ? "BTC-USDT" : "ETH-USDT";

    $("qmsChartStatus").textContent = "Updating...";
    draw();

    try {
        const query = new URLSearchParams({
            symbol:selectedSymbol,
            interval:selectedInterval
        });

        const response = await fetch(
            "/qms-chart/api/candles?"+query,
            {cache:"no-store",signal:controller.signal}
        );

        if(!response.ok) throw Error("Data unavailable");

        const data = await response.json();

        if(version !== requestVersion) return;

        let incoming;

        if(Array.isArray(data)){
            incoming = data.map(c => ({
                time: Number(c[0]),
                open: Number(c[1]),
                high: Number(c[2]),
                low: Number(c[3]),
                close: Number(c[4]),
                volume: Number(c[5])
            }));
        } else {
            if(data?.symbol !== selectedSymbol ||
               data?.interval !== selectedInterval ||
               !Array.isArray(data?.candles)){
                throw Error("Market response mismatch");
            }

            incoming = data.candles.map(c => ({
                time: Number(c.time),
                open: Number(c.open),
                high: Number(c.high),
                low: Number(c.low),
                close: Number(c.close),
                volume: Number(c.volume)
            }));
        }

        if(!incoming.length || incoming.some(c =>
            !Number.isSafeInteger(c.time) ||
            c.time <= 0 ||
            ![c.open,c.high,c.low,c.close,c.volume]
                .every(Number.isFinite) ||
            Math.min(c.open,c.high,c.low,c.close) <= 0 ||
            c.high < Math.max(c.open,c.close) ||
            c.low > Math.min(c.open,c.close) ||
            c.volume < 0
        )){
            throw Error("Invalid candle data");
        }

        candles = [...new Map(
            incoming.map(c => [c.time,c])
        ).values()].sort((a,b)=>a.time-b.time);

        const last = candles.at(-1);

        $("qmsChartPrice").textContent =
            fmt(last.close)+" USDT";

        $("qmsChartPrice").style.color =
            last.close >= last.open
            ? "#35c99b" : "#f06478";

        $("qmsChartStatus").textContent =
            "Updated "+new Date().toLocaleTimeString("en-US");

    } catch(error) {
        if(version !== requestVersion) return;

        candles = [];
        hover = -1;

        $("qmsChartPrice").textContent = "—";
        $("qmsChartOHLC").textContent = "—";
        $("qmsChartStatus").textContent = "Data unavailable";
    } finally {
        if(version === requestVersion){
            loading = false;
            draw();
        }
    }
}

document.querySelectorAll(
    "#qmsPriceChart [data-interval]"
).forEach(button=>{
    button.addEventListener("click",()=>{
        interval = button.dataset.interval;

        document.querySelectorAll(
            "#qmsPriceChart [data-interval]"
        ).forEach(b=>{
            b.classList.toggle("active",b===button);
        });

        void loadChart(true);
    });
});

market.addEventListener("change",()=>{
    void loadChart(true);
});

canvas.addEventListener("pointermove",event=>{
    const width = canvas.clientWidth-96;
    if(!candles.length || width <= 0) return;

    hover = Math.max(
        0,
        Math.min(
            candles.length-1,
            Math.floor(
                (event.offsetX-10)/width*candles.length
            )
        )
    );

    draw();
});

canvas.addEventListener("pointerleave",()=>{
    hover = -1;
    draw();
});

new ResizeObserver(draw).observe(
    $("qmsPriceChart")
);

void loadChart(true);

setInterval(()=>{
    if(!document.hidden) void loadChart();
},15000);