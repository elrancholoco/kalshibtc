// 9-level rating (-4..+4): sign = side (+UP, -DOWN), magnitude from the fee-adjusted edge of the model's side vs the Kalshi ask.
// Thresholds = the four positive bands of the earlier 1-5 scale: (0,2], (2,5], (5,10], >10 pts. 0 = no positive edge on either side.
// Probabilities: out-of-sample walk-forward (oos_sel_3000.json). Quotes: all settled Kalshi KXBTC15M 1-min candles in kalshi.json.
const fs = require('fs'); const { KB } = require('./lib'); const U = KB.U;
const { meta } = JSON.parse(fs.readFileSync('rows.json')); const o = JSON.parse(fs.readFileSync(process.argv[2] || 'oos_sel_3000.json')).P; const K = JSON.parse(fs.readFileSync('kalshi.json'));
const n = meta.C.length, C = meta.C, E = meta.e; const idx = new Map(); for (let i = 0; i < n; i++) if (o.sel[i] != null) idx.set(C[i] + ':' + E[i], i);
const fee = p => U.takerFeePerContract(p, 100, 1);
const TH = [0.02, 0.05, 0.10];
const mag = edge => edge <= 0 ? 0 : edge <= TH[0] ? 1 : edge <= TH[1] ? 2 : edge <= TH[2] ? 3 : 4;
const rows = [];
for (const [tk, m] of Object.entries(K)) { if (!m.c || !m.result) continue; const yk = m.result === 'yes' ? 1 : 0; const qm = new Map(m.c.map(c => [c[0], c]));
  for (let e = 1; e <= 14; e++) { const i = idx.get(m.close + ':' + e); if (i == null) continue; const q = qm.get(m.close - 900 + 60 * e); if (!q) continue; const [, bid, ask] = q; if (!(bid > 0 && ask > 0 && ask < 1 && ask - bid <= 0.1)) continue;
    const p = o.sel[i], eY = p - ask - fee(ask), noAsk = 1 - bid, eN = (1 - p) - noAsk - fee(noAsk); const side = eY >= eN ? 1 : -1, edge = Math.max(eY, eN), price = side > 0 ? ask : noAsk, cost = price + fee(price), win = side > 0 ? yk : 1 - yk;
    const mg = mag(edge); rows.push({ tk, e, level: mg === 0 ? 0 : side * mg, edge, pnl: win - cost, cost, win, price }); } }
function stats(sub) { const mk = new Map(); for (const r of sub) { const a = mk.get(r.tk) || [0, 0]; a[0] += r.pnl; a[1]++; mk.set(r.tk, a); } const v = [...mk.values()]; let seed = 3; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647; const bs = []; for (let b = 0; b < 2000; b++) { let s = 0, c = 0; for (let k = 0; k < v.length; k++) { const x = v[Math.floor(rnd() * v.length)]; s += x[0]; c += x[1]; } bs.push(c ? s / c : 0); } bs.sort((a, b) => a - b);
  const pnl = sub.reduce((a, r) => a + r.pnl, 0), cost = sub.reduce((a, r) => a + r.cost, 0); return { n: sub.length, markets: v.length, win: sub.length ? +(sub.reduce((a, r) => a + r.win, 0) / sub.length * 100).toFixed(1) : null, avgPrice: sub.length ? +(sub.reduce((a, r) => a + r.price, 0) / sub.length).toFixed(3) : null, pnlPerBet: sub.length ? +(pnl / sub.length).toFixed(4) : null, roi: cost ? +(pnl / cost * 100).toFixed(2) : null, ci95: sub.length ? [+(bs[50]).toFixed(4), +(bs[1949]).toFixed(4)] : null }; }
const band = m => m === 0 ? [-9, 0] : m === 1 ? [0, 0.02] : m === 2 ? [0.02, 0.05] : m === 3 ? [0.05, 0.10] : [0.10, 9];
const levels = []; for (const lv of [-4, -3, -2, -1, 0, 1, 2, 3, 4]) { const b = band(Math.abs(lv)); levels.push({ level: lv, lo: b[0], hi: b[1], ...stats(rows.filter(r => r.level === lv)) }); }
// one bet per contract: first minute at which |level| >= 3
const first = new Map(); for (const r of rows.sort((a, b) => a.e - b.e)) if (Math.abs(r.level) >= 3 && !first.has(r.tk)) first.set(r.tk, r);
const byLevelFirst = {}; for (const lv of [-4, -3, 3, 4]) byLevelFirst[lv] = stats([...first.values()].filter(r => r.level === lv));
const days = [...new Set(Object.values(K).map(m => Math.floor((m.close - 1) / 86400)))];
const out = { thresholds: TH, levels, firstBetMag3: { all: stats([...first.values()]), byLevel: byLevelFirst }, days: days.length, from: Math.min(...Object.values(K).map(m => m.close)), to: Math.max(...Object.values(K).map(m => m.close)), rows: rows.length };
fs.writeFileSync('edge9.json', JSON.stringify(out, null, 1));
for (const L of levels) console.log(String(L.level).padStart(3), 'n', String(L.n).padStart(6), 'win', L.win, 'price', L.avgPrice, 'pnl', L.pnlPerBet, 'ci', L.ci95 && L.ci95.join('..'));
console.log('days', out.days, 'first bet |lvl|>=3', JSON.stringify(out.firstBetMag3.all));
