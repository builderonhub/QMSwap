const routes = {
    config: "GET",
    book: "GET",
    orders: "POST",
    "market-orders": "POST"
};

export default async function handler(req,res){
    res.setHeader("Cache-Control","no-store");

    const endpoint = req.query.endpoint;

    if(
        typeof endpoint !== "string" ||
        !Object.hasOwn(routes,endpoint) ||
        routes[endpoint] !== req.method
    ){
        return res.status(405).json({
            error:"Unsupported trading API."
        });
    }

    const backend = process.env.QMS_BACKEND_URL;
    const secret = process.env.QMS_PROXY_SECRET;

    if(!backend || !secret){
        return res.status(503).json({
            error:"Cloud trading service is not configured."
        });
    }

    try{
        const base = new URL(backend);

        if(base.protocol !== "https:"){
            throw Error("HTTPS backend required.");
        }

        let body;

        if(req.method==="POST"){
            if(
                req.headers.origin &&
                new URL(req.headers.origin).host !== req.headers.host
            ){
                return res.status(403).json({
                    error:"Invalid origin."
                });
            }

            if(!req.headers["content-type"]?.startsWith(
                "application/json"
            )){
                return res.status(415).json({
                    error:"JSON required."
                });
            }

            body = JSON.stringify(
                typeof req.body==="string"
                    ? JSON.parse(req.body)
                    : req.body
            );

            if(!body || Buffer.byteLength(body)>32768){
                return res.status(413).json({
                    error:"Invalid order payload."
                });
            }
        }

        const url = new URL(
            "/perpdex/api/"+endpoint,base
        );

        const upstream = await fetch(url,{
            method:req.method,
            headers:{
                "Content-Type":"application/json",
                "X-QMS-Proxy-Secret":secret
            },
            body,
            redirect:"error",
            cache:"no-store",
            signal:AbortSignal.timeout(25000)
        });

        const data = await upstream.json();

        return res.status(upstream.status).json(data);

    }catch{
        return res.status(503).json({
            error:req.method==="POST"
                ? "Submission state unknown. Check orders and positions before retrying."
                : "Trading service temporarily unavailable."
        });
    }
}