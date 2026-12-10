export default async function handler(req,res){
    if(req.method!=="GET"){
        return res.status(405).end();
    }

    const symbol = String(req.query.symbol||"");
    const interval = String(req.query.interval||"1h");

    if(
        !["BTCUSDT","ETHUSDT"].includes(symbol) ||
        !["1m","5m","15m","1h","4h","1d"].includes(interval)
    ){
        return res.status(400).json({
            error:"Invalid market or interval."
        });
    }

    try{
        const url = new URL(
            "https://data-api.binance.vision/api/v3/klines"
        );

        url.searchParams.set("symbol",symbol);
        url.searchParams.set("interval",interval);
        url.searchParams.set("limit","120");

        const response = await fetch(url,{
            signal:AbortSignal.timeout(10000),
            redirect:"error",
            cache:"no-store"
        });

        if(!response.ok){
            throw Error("Market source unavailable.");
        }

        const rows = await response.json();

        if(!Array.isArray(rows)){
            throw Error("Invalid market response.");
        }

        res.setHeader("Cache-Control","no-store");

        return res.status(200).json(rows);

    }catch{
        return res.status(503).json({
            error:"Market chart temporarily unavailable."
        });
    }
}