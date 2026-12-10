const ROUTES=Object.freeze({config:'GET',book:'GET',price:'GET','market-quote':'POST'});
export function createApi(getRuntime){
 return async function(req,res){
  res.setHeader('Cache-Control','no-store');
  const out=(status,data)=>res.status(status).json(data);
  const ep=req.query?.endpoint;
  if(typeof ep!=='string'||!Object.hasOwn(ROUTES,ep)||ROUTES[ep]!==req.method)return out(405,{error:'Unsupported trading API.'});
  const url=new URL('/perpdex/api/'+ep,'http://localhost');
  if(ep==='price'){
    const m=req.query.market;
    if(m!=='0'&&m!=='1')return out(400,{error:'Invalid market.'});
    url.searchParams.set('market',m);
  }
  let body='';
  if(req.method==='POST'){
   if(!req.headers['content-type']?.startsWith('application/json'))return out(415,{error:'JSON required.'});
   try{
    if(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)return out(403,{error:'Invalid origin.'});
    if(req.body!==undefined)body=typeof req.body==='string'?req.body:JSON.stringify(req.body);
    else for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>4096)return out(413,{error:'Request too large.'});}
    if(!body||Buffer.byteLength(body)>4096)return out(413,{error:'Invalid request size.'});
    const obj=JSON.parse(body);if(!obj||Array.isArray(obj)||typeof obj!=='object')return out(400,{error:'Invalid order.'});
   }catch{return out(400,{error:'Invalid order.'});}
  }
  try{
   const runtime=await getRuntime();
   const request={method:req.method,url:url.pathname+url.search,headers:{'content-type':'application/json',host:'localhost'},async *[Symbol.asyncIterator](){if(body)yield Buffer.from(body);}};
   let status=500,ended=false;
   await runtime.handler(request,{writeHead(n){status=n;},end(data){if(ended)throw Error('duplicate response');ended=true;out(status,JSON.parse(data));}});
   if(!ended)return out(503,{error:'Trading response unavailable.'});
  }catch(e){console.warn('P2 function failed:',e?.code||e?.name||'Error');return out(503,{error:'Trading service temporarily unavailable.'});}
 };
}