// Settled KXBTC15M markets over the last N days + 1-minute candlesticks (yes bid/ask) -> kalshi.json
const https=require('https'),fs=require('fs');const DAYS=+process.argv[2]||30,OUT='kalshi.json';
const B='https://api.elections.kalshi.com/trade-api/v2/';const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function get(p){return new Promise((res,rej)=>https.get(B+p,{headers:{accept:'application/json','user-agent':'KalshiBTC-research'}},r=>{let b='';r.on('data',c=>b+=c);r.on('end',()=>r.statusCode===200?res(JSON.parse(b)):rej(new Error(r.statusCode+' '+b.slice(0,100))))}).on('error',rej))}
async function g(p){for(let k=0;;k++){try{return await get(p)}catch(e){if(k>6)throw e;await sleep(1000*(k+1))}}}
(async()=>{let out={};try{out=JSON.parse(fs.readFileSync(OUT))}catch(e){}
const now=Math.floor(Date.now()/1000),min=now-DAYS*86400;let cur='',mk=[];
do{const j=await g(`markets?series_ticker=KXBTC15M&status=settled&limit=1000&min_close_ts=${min}`+(cur?`&cursor=${cur}`:''));mk=mk.concat(j.markets);cur=j.cursor;await sleep(200)}while(cur);
console.log('markets',mk.length);let n=0;
for(const m of mk){if(out[m.ticker]&&out[m.ticker].c)continue;const c=Date.parse(m.close_time)/1000,o=Date.parse(m.open_time)/1000;
 const rec={close:c,open:o,strike:m.floor_strike,exp:+m.expiration_value,result:m.result};
 try{const j=await g(`series/KXBTC15M/markets/${m.ticker}/candlesticks?start_ts=${o}&end_ts=${c}&period_interval=1`);
 rec.c=(j.candlesticks||[]).map(x=>[x.end_period_ts,+(x.yes_bid&&x.yes_bid.close_dollars),+(x.yes_ask&&x.yes_ask.close_dollars),+(x.price&&x.price.close_dollars)||null]);}catch(e){rec.err=String(e)}
 out[m.ticker]=rec;if(++n%100===0){console.log(n);fs.writeFileSync(OUT,JSON.stringify(out))}await sleep(150)}
fs.writeFileSync(OUT,JSON.stringify(out));console.log('done',Object.keys(out).length)})();
