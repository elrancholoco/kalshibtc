// Fetch Coinbase BTC-USD 1-minute candles for N days into m1.json (t -> [o,h,l,c,v])
const https=require('https'),fs=require('fs');
const DAYS=+process.argv[2]||370, OUT='m1.json';
let have={}; try{have=JSON.parse(fs.readFileSync(OUT))}catch(e){}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function get(s,e){const url=`https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=60&start=${new Date(s*1000).toISOString()}&end=${new Date(e*1000).toISOString()}`;
return new Promise((res,rej)=>https.get(url,{headers:{'user-agent':'KalshiBTC-research'}},r=>{let b='';r.on('data',c=>b+=c);r.on('end',()=>r.statusCode===200?res(JSON.parse(b)):rej(new Error(r.statusCode+' '+b.slice(0,80))))}).on('error',rej));}
(async()=>{const now=Math.floor(Date.now()/1000/60)*60, floor=now-DAYS*86400; let n=0;
const spans=[];for(let b=now;b>floor;b-=300*60)spans.push([b-300*60,b-60]);
let i=0;async function worker(){while(i<spans.length){const [a,b]=spans[i++];
 let ok=false; for(let k=0;k<6&&!ok;k++){try{const rows=await get(a,b);for(const r of rows)have[r[0]]=[r[3],r[2],r[1],r[4],r[5]];ok=true}catch(e){await sleep(1500*(k+1))}}
 if(++n%100===0){console.log(n,'/',spans.length);fs.writeFileSync(OUT,JSON.stringify(have))} await sleep(250);}}
await Promise.all([worker(),worker()]);fs.writeFileSync(OUT,JSON.stringify(have));console.log('done',Object.keys(have).length)})();
