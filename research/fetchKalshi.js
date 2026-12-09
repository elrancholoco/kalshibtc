// Settled KXBTC15M markets from Dec 1 2026 (or DAYS ago, whichever is later... accumulation) + 1-minute candlesticks (yes bid/ask) -> kalshi.json
// Incremental: already-fetched contracts are kept; only new settled contracts are downloaded. START fixes the history start so history accumulates.
const https=require('https'),fs=require('fs');const OUT='kalshi.json';
const START=Math.max(Date.parse('2026-11-01T00:00:00Z')/1000, Math.floor(Date.now()/1000) - (+process.argv[2]||400)*86400);
const B='https://api.elections.kalshi.com/trade-api/v2/';const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function get(p){return new Promise((res,rej)=>https.get(B+p,{headers:{accept:'application/json','user-agent':'KalshiBTC-research'}},r=>{let b='';r.on('data',c=>b+=c);r.on('end',()=>r.statusCode===200?res(JSON.parse(b)):rej(new Error(r.statusCode+' '+b.slice(0,100))))}).on('error',rej))}
async function g(p){for(let k=0;;k++){try{return await get(p)}catch(e){if(k>6)throw e;await sleep(1000*(k+1))}}}
(async()=>{let out={};try{out=JSON.parse(fs.readFileSync(OUT))}catch(e){}
let cur='',mk=[];
do{const j=await g(`markets?series_ticker=KXBTC15M&status=settled&limit=1000&min_close_ts=${START}`+(cur?`&cursor=${cur}`:''));mk=mk.concat(j.markets);cur=j.cursor;await sleep(200)}while(cur);
console.log('settled markets listed',mk.length);let n=0;
const REFETCH=process.argv.includes('--refetch');
for(const m of mk){if(out[m.ticker]&&out[m.ticker].c&&(!REFETCH||(out[m.ticker].c[0]&&out[m.ticker].c[0].length>=6)))continue;const c=Date.parse(m.close_time)/1000,o=Date.parse(m.open_time)/1000;
 const rec={close:c,open:o,strike:m.floor_strike,exp:+m.expiration_value,result:m.result};
 try{const j=await g(`series/KXBTC15M/markets/${m.ticker}/candlesticks?start_ts=${o}&end_ts=${c}&period_interval=1`);
 rec.c=(j.candlesticks||[]).map(x=>[x.end_period_ts,+(x.yes_bid&&x.yes_bid.close_dollars),+(x.yes_ask&&x.yes_ask.close_dollars),+(x.price&&x.price.close_dollars)||null,+(x.volume_fp||0),+(x.open_interest_fp||0)]);}catch(e){rec.err=String(e)}
 out[m.ticker]=rec;if(++n%100===0){console.log('fetched',n);fs.writeFileSync(OUT,JSON.stringify(out))}await sleep(120)}
fs.writeFileSync(OUT,JSON.stringify(out));console.log('done',Object.keys(out).length,'new',n)})();
