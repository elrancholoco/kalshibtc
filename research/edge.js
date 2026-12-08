const fs = require('fs'); const { KB } = require('./lib'); const U = KB.U;
const { meta } = JSON.parse(fs.readFileSync('rows.json')); const o = JSON.parse(fs.readFileSync(process.argv[2] || 'oos_sel_3000.json')).P; const K = JSON.parse(fs.readFileSync('kalshi.json'));
const n = meta.C.length, C = meta.C, E = meta.e; const idx = new Map(); for (let i = 0; i < n; i++) if (o.sel[i] != null) idx.set(C[i] + ':' + E[i], i);
const fee = p => U.takerFeePerContract(p, 100, 1);
const B = [[-9, 0, 1], [0, 0.02, 2], [0.02, 0.05, 3], [0.05, 0.10, 4], [0.10, 9, 5]];
const rows = [];
for (const [tk, m] of Object.entries(K)) { if (!m.c || !m.result) continue; const yk = m.result === 'yes' ? 1 : 0; const qm = new Map(m.c.map(c => [c[0], c]));
  for (let e = 1; e <= 14; e++) { const i = idx.get(m.close + ':' + e); if (i == null) continue; const q = qm.get(m.close - 900 + 60 * e); if (!q) continue; const [, bid, ask] = q; if (!(bid > 0 && ask > 0 && ask < 1 && ask - bid <= 0.1)) continue;
    const p = o.sel[i], eY = p - ask - fee(ask), noAsk = 1 - bid, eN = (1 - p) - noAsk - fee(noAsk); const side = eY >= eN ? 1 : 0, edge = Math.max(eY, eN), price = side ? ask : noAsk, cost = price + fee(price), win = side ? yk : 1 - yk;
    rows.push({ tk, e, edge, pnl: win - cost, cost, win, price }); } }
function stats(sub) { const mk = new Map(); for (const r of sub) { const a = mk.get(r.tk) || [0, 0]; a[0] += r.pnl; a[1]++; mk.set(r.tk, a); } const v = [...mk.values()]; let seed = 3; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647; const bs = []; for (let b = 0; b < 2000; b++) { let s = 0, c = 0; for (let k = 0; k < v.length; k++) { const x = v[Math.floor(rnd() * v.length)]; s += x[0]; c += x[1]; } bs.push(s / c); } bs.sort((a, b) => a - b);
  const pnl = sub.reduce((a, r) => a + r.pnl, 0), cost = sub.reduce((a, r) => a + r.cost, 0); return { n: sub.length, markets: v.length, win: +(sub.reduce((a, r) => a + r.win, 0) / sub.length * 100).toFixed(1), avgPrice: +(sub.reduce((a, r) => a + r.price, 0) / sub.length).toFixed(3), pnlPerBet: +(pnl / sub.length).toFixed(4), roi: +(pnl / cost * 100).toFixed(2), ci95: [+bs[50].toFixed(4), +bs[1949].toFixed(4)] }; }
const out = { buckets: B.map(([a, b, r]) => ({ r, lo: a, hi: b, ...stats(rows.filter(x => x.edge > a && x.edge <= b)) })) };
// first qualifying minute per market only (one bet per contract), edge > 5 pts
for (const thr of [0.02, 0.05, 0.10]) { const first = new Map(); for (const r of rows.sort((a, b) => a.e - b.e)) if (r.edge > thr && !first.has(r.tk)) first.set(r.tk, r); out['firstBet>' + thr] = stats([...first.values()]); }
for (const [lo, hi] of [[1, 4], [5, 9], [10, 14]]) out['edge>5 e' + lo + '-' + hi] = stats(rows.filter(r => r.edge > 0.05 && r.e >= lo && r.e <= hi));
const days = new Set(Object.values(K).map(m => Math.floor(m.close / 86400))); out.days = days.size; out.from = Math.min(...Object.values(K).map(m => m.close)); out.to = Math.max(...Object.values(K).map(m => m.close));
fs.writeFileSync('edge.json', JSON.stringify(out, null, 1)); console.log(JSON.stringify(out, null, 0));
