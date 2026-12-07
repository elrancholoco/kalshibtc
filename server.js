#!/usr/bin/env node
// KalshiBTC server: serves the static app and a tiny read-only Kalshi proxy.
// Why: Kalshi's public API answers 403 to requests that carry a browser Origin header, so a web page
// cannot read Kalshi prices directly. This proxy forwards GET requests from /kalshi/* to
// https://api.elections.kalshi.com/trade-api/v2/* without an Origin header.
// Usage: node server.js [port]   (default: process.env.PORT or 8787)
// Binds 0.0.0.0 so hosted platforms (Render, Railway) can reach the process.
const http = require('http'), https = require('https'), fs = require('fs'), path = require('path');
const PORT = +process.argv[2] || +process.env.PORT || 8787;
const HOST = '0.0.0.0';
const ROOT = __dirname;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.md': 'text/plain' };
const cache = new Map();
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/healthz') {
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    return res.end('ok');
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
}).listen(PORT, HOST, () => console.log(`KalshiBTC on http://${HOST}:${PORT}  (health /healthz, Kalshi proxy /kalshi/*)`));
