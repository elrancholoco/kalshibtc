#!/usr/bin/env node
// KalshiBTC server: serves the static app and a tiny read-only Kalshi proxy.
// Why: Kalshi's public API answers 403 to requests that carry a browser Origin header, so a web page
// cannot read Kalshi prices directly. This proxy forwards GET requests from /kalshi/* to
// https://api.elections.kalshi.com/trade-api/v2/* without an Origin header.
// Usage: node server.js [port]   (default: process.env.PORT or 8787)
// Binds 0.0.0.0 so hosted platforms (Render, Railway) can reach the process.
const http = require('http'), https = require('https'), fs = require('fs'), path = require('path'), os = require('os'), zlib = require('zlib');
const PORT = +process.argv[2] || +process.env.PORT || 8787;
const HOST = '0.0.0.0';
const ROOT = __dirname;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.md': 'text/plain' };
const cache = new Map();
// ---------- /api/endings: 15-minute BRTI-proxy endings, built from Coinbase and cached in memory ----------
// Ending at mark m (a :00/:15/:30/:45 ET boundary) = OHLC4 of the Coinbase 1-minute candle that starts at m-60 ("exact").
// 368 days (360-day Stats window + 7 days of market-type lookback + 1) of 1-minute candles is ~530k bars (~1,770 requests),
// so the build is staged and throttled (~3 requests/s, first full exact pass about 10 minutes):
//   1) "approx": Coinbase 15-minute candles (granularity 900). The close of the bar that ends at the mark is used as the
//      ending (118 requests for 368 days, ready in about 40 s). Measured against the exact proxy over 40 days:
//      94.5% direction agreement on every 15-min change, 99.7% on moves of at least 0.10%.
//   2) "exact": 1-minute candles, newest day first, replacing approx values as they arrive.
// The cache lives in memory and in a JSON file (DATA_DIR or the OS temp dir); host disks are ephemeral, so a restart rebuilds.
const END_DAYS = 368, END_STEP = 900, CB_CANDLES = 'https://api.exchange.coinbase.com/products/BTC-USD/candles';
const E = { approx: new Map(), exact: new Map(), miss: new Set(), building: false, err: null, passes: 0, approxFrom: null, exactFrom: null, ver: 0, file: path.join(process.env.DATA_DIR || os.tmpdir(), 'kalshibtc-endings.json') };
const sleep = ms => new Promise(r => setTimeout(r, ms));
let gate = Promise.resolve();
const throttle = () => (gate = gate.then(() => sleep(320)));
function cbGet(gran, s, e) {
  const url = `${CB_CANDLES}?granularity=${gran}&start=${new Date(s * 1000).toISOString()}&end=${new Date(e * 1000).toISOString()}`;
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { accept: 'application/json', 'user-agent': 'KalshiBTC' } }, r => {
      const chunks = []; r.on('data', c => chunks.push(c));
      r.on('end', () => { const body = Buffer.concat(chunks).toString(); if (r.statusCode !== 200) return reject(new Error('Coinbase HTTP ' + r.statusCode + ' ' + body.slice(0, 80))); try { resolve(JSON.parse(body)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}
async function cbRows(gran, s, e) {
  for (let i = 0; ; i++) { await throttle(); try { return await cbGet(gran, s, e); } catch (err) { if (i >= 4) throw err; await sleep(1000 * (i + 1)); } }
}
try { const j = JSON.parse(fs.readFileSync(E.file, 'utf8')); for (const [m, p] of j.approx || []) E.approx.set(m, p); for (const [m, p] of j.exact || []) E.exact.set(m, p); for (const m of j.miss || []) E.miss.add(m); console.log(`endings cache loaded: ${E.approx.size} approx, ${E.exact.size} exact`); } catch (e) { /* none yet */ }
function persist() { try { fs.writeFileSync(E.file, JSON.stringify({ approx: [...E.approx], exact: [...E.exact], miss: [...E.miss] })); } catch (e) { /* read-only disk is fine */ } }
async function buildEndings() {
  if (E.building) return; E.building = true;
  try {
    const now = Math.floor(Date.now() / 1000), last = Math.floor(now / END_STEP) * END_STEP, floor = last - END_DAYS * 86400;
    // 1) approx from 15-minute candles, newest chunk first (300 bars = 75 h each)
    const spanA = 300 * 900;
    for (let b = last + 900, i = 0; b > floor; b -= spanA, i++) {
      const a = Math.max(floor - 900, b - spanA);
      let need = i === 0; for (let m = a + 900; m <= b && !need; m += 900) if (m <= last && !E.approx.has(m) && !E.exact.has(m)) need = true;
      if (!need) { E.approxFrom = Math.min(E.approxFrom || b, a); continue; }
      const rows = await cbRows(900, a, b);
      for (const r of rows) { const m = r[0] + 900; if (m <= last && m > floor - 900) E.approx.set(m, r[4]); }
      E.approxFrom = a; E.ver++;
    }
    persist();
    // 2) exact OHLC4 from 1-minute candles, newest chunk first (300 bars = 5 h each)
    const spanE = 300 * 60; let n = 0;
    for (let b = last + 60, i = 0; b > floor; b -= spanE, i++) {
      const a = Math.max(floor - 60, b - spanE);
      let need = i === 0; for (let m = Math.ceil((a + 60) / 900) * 900; m < b + 60 && !need; m += 900) if (m <= last && !E.exact.has(m) && !E.miss.has(m)) need = true;
      if (!need) { E.exactFrom = Math.min(E.exactFrom || a, a); continue; }
      const rows = await cbRows(60, a, b); const have = new Set();
      for (const r of rows) { const m = r[0] + 60; if (m % 900 === 0 && m <= last) { E.exact.set(m, (r[1] + r[2] + r[3] + r[4]) / 4); have.add(m); E.miss.delete(m); } }
      const kmax = Math.min(last, b - 1);
      for (let m = Math.ceil((a + 60) / 900) * 900; m <= kmax; m += 900) if (!have.has(m) && !E.exact.has(m) && m < last - 3600) E.miss.add(m); // gaps older than an hour: stop retrying
      E.exactFrom = a; E.ver++; if (++n % 25 === 0) persist();
    }
    persist(); E.err = null; E.passes++;
  } catch (e) { E.err = String(e.message || e); console.error('endings build:', E.err); }
  E.building = false;
}
// step 900 = every 15-minute ending; step 3600 = hourly endings only (the :00 ET marks, same BRTI proxy) for a 4x smaller payload
function endingsPayload(days, step = END_STEP) {
  const now = Math.floor(Date.now() / 1000), last = Math.floor(now / step) * step, start = last - days * 86400, px = [], ex = []; let nEx = 0, nAp = 0;
  for (let m = start; m <= last; m += step) { const e = E.exact.get(m), a = E.approx.get(m); if (e != null) { px.push(Math.round(e * 100) / 100); ex.push('1'); nEx++; } else if (a != null) { px.push(Math.round(a * 100) / 100); ex.push('0'); nAp++; } else { px.push(null); ex.push('-'); } }
  const exactDays = E.exactFrom ? Math.max(0, (last - E.exactFrom) / 86400) : 0, approxDays = E.approxFrom ? Math.max(0, (last - E.approxFrom) / 86400) : 0;
  return { ok: true, now, last, start, step, days, maxDays: END_DAYS, px, ex: ex.join(''), counts: { exact: nEx, approx: nAp, total: px.length }, status: { building: E.building, passes: E.passes, exactDays: Math.round(exactDays * 10) / 10, approxDays: Math.round(approxDays * 10) / 10, error: E.err, ver: E.ver } };
}
buildEndings(); setInterval(buildEndings, 120000);

http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/healthz') {
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    return res.end('ok');
  }
  if (u.pathname === '/api/endings') {
    if (req.method !== 'GET') { res.writeHead(405); return res.end(); }
    const days = Math.max(1, Math.min(END_DAYS, parseInt(u.searchParams.get('days'), 10) || 30));
    if (!E.approx.size && !E.exact.size) { res.writeHead(503, { 'content-type': 'application/json', 'retry-after': '5' }); return res.end(JSON.stringify({ ok: false, building: E.building, error: E.err || 'building first pass', status: { building: E.building, error: E.err } })); }
    const step = u.searchParams.get('step') === '3600' ? 3600 : END_STEP;
    const body = Buffer.from(JSON.stringify(endingsPayload(days, step)));
    const h = { 'content-type': 'application/json', 'cache-control': 'no-cache' };
    if (/\bgzip\b/.test(req.headers['accept-encoding'] || '')) { h['content-encoding'] = 'gzip'; res.writeHead(200, h); return res.end(zlib.gzipSync(body)); }
    res.writeHead(200, h); return res.end(body);
  }
  if (u.pathname.startsWith('/kalshi/')) {
    if (req.method !== 'GET') { res.writeHead(405); return res.end(); }
    const sub = u.pathname.slice(8);
    if (!/^(events|markets|series)(\/[A-Za-z0-9_.\-]+)*$/.test(sub)) { res.writeHead(400); return res.end('blocked path'); }
    const target = 'https://api.elections.kalshi.com/trade-api/v2/' + sub + u.search;
    const hit = cache.get(target); if (hit && Date.now() - hit.t < 2500) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(hit.body); }
    https.get(target, { headers: { 'accept': 'application/json', 'user-agent': 'KalshiBTC' } }, r => {
      const chunks = []; r.on('data', c => chunks.push(c)); r.on('end', () => { const body = Buffer.concat(chunks); if (r.statusCode === 200) cache.set(target, { t: Date.now(), body }); res.writeHead(r.statusCode, { 'content-type': r.headers['content-type'] || 'application/json' }); res.end(body); });
    }).on('error', e => { res.writeHead(502); res.end(JSON.stringify({ error: String(e) })); });
    return;
  }
  let p = decodeURIComponent(u.pathname); if (p === '/') p = '/index.html';
  const f = path.normalize(path.join(ROOT, p)); if (!f.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (err, data) => { if (err) { res.writeHead(404); return res.end('not found'); } res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-cache' }); res.end(data); });
}).listen(PORT, HOST, () => console.log(`KalshiBTC on http://${HOST}:${PORT}  (health /healthz, Kalshi proxy /kalshi/*, endings /api/endings)`));
