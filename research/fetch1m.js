// Coinbase BTC-USD 1-minute candles (incremental: only re-downloads 5-hour chunks that are incomplete) -> m1.json (t -> [o,h,l,c,v])
const https=require('https'),fs=require('fs');
const DAYS=+process.argv[2]||370, OUT='m1.json', CH=300*60;
let have={}; try{have=JSON.parse(fs.readFileSync(OUT))}catch(e){}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function get(s,e){const url=`https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=60&start=${new Date(s*1000).toISOString()}&end=${new Date(e*1000).toISOString()}`;
return new Promise((res,rej)=>https.get(url,{headers:{'user-agent':'KalshiBTC-research'}},r=>{let b='';r.on('data',c=>b+=c);r.on('end',()=>r.statusCode===200?res(JSON.parse(b)):rej(new Error(r.statusCode+' '+b.slice(0,80))))}).on('error',rej));}
(async()=>{const now=Math.floor(Date.now()/1000/60)*60, floor=now-DAYS*86400;
const spans=[];for(let b=now;b>floor;b-=CH){const a=Math.max(floor,b-CH);let miss=0;for(let t=a;t<b;t+=60)if(!have[t])miss++;if(miss>0.02*(b-a)/60||b===now)spans.push([a,b]);}
console.log('chunks to fetch',spans.length);let i=0;
async function worker(){while(i<spans.length){const [a,b]=spans[i++];
 for(let k=0;k<6;k++){try{const rows=await get(a,b-60);for(const r of rows)have[r[0]]=[r[3],r[2],r[1],r[4],r[5]];break}catch(e){await sleep(1500*(k+1))}} await sleep(250);}}
await Promise.all([worker(),worker(),worker()]);
// prune to DAYS+3
for(const t of Object.keys(have))if(+t<floor-3*86400)delete have[t];
fs.writeFileSync(OUT,JSON.stringify(have));console.log('done',Object.keys(have).length)})();
