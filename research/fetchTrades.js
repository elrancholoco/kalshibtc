// Public Kalshi trades (anonymous; no trader ids) for settled KXBTC15M contracts in kalshi.json, newest first, last DAYS days.
// Stores per contract per minute: [minuteEndTs, takerYesCount, takerNoCount, trades] -> trades.json (incremental)
const https=require('https'),fs=require('fs');const DAYS=+process.argv[2]||10,OUT='trades.json';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function get(p){return new Promise((res,rej)=>https.get('https://api.elections.kalshi.com/trade-api/v2/'+p,{headers:{accept:'application/json','user-agent':'KalshiBTC-research'}},r=>{let b='';r.on('data',c=>b+=c);r.on('end',()=>r.statusCode===200?res(JSON.parse(b)):rej(new Error(r.statusCode+'')))}).on('error',rej))}
async function g(p){for(let k=0;;k++){try{return await get(p)}catch(e){if(k>8)throw e;await sleep(1500*(k+1))}}}
(async()=>{const K=JSON.parse(fs.readFileSync('kalshi.json'));let out={};try{out=JSON.parse(fs.readFileSync(OUT))}catch(e){}
const min=Date.now()/1000-DAYS*86400;const tks=Object.entries(K).filter(([t,m])=>m.close>=min&&!out[t]).sort((a,b)=>b[1].close-a[1].close);console.log('to fetch',tks.length);let n=0;
for(const [tk,m] of tks){const agg=new Map();let cur='';
 try{do{const j=await g(`markets/trades?ticker=${tk}&limit=1000`+(cur?`&cursor=${cur}`:''));for(const t of j.trades){const ts=Date.parse(t.created_time)/1000,mk=Math.ceil(ts/60)*60;const a=agg.get(mk)||[mk,0,0,0];const c=+t.count_fp;if(t.taker_side==='yes')a[1]+=c;else a[2]+=c;a[3]++;agg.set(mk,a)}cur=j.cursor;await sleep(220)}while(cur);
 out[tk]=[...agg.values()].sort((a,b)=>a[0]-b[0]).map(a=>[a[0],+a[1].toFixed(2),+a[2].toFixed(2),a[3]]);}catch(e){console.log('fail',tk,String(e))}
 if(++n%50===0){console.log(n);fs.writeFileSync(OUT,JSON.stringify(out))}}
fs.writeFileSync(OUT,JSON.stringify(out));console.log('done',Object.keys(out).length)})();
