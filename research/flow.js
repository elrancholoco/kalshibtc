// Kalshi trade-flow test (only the window with Kalshi data). Does Kalshi volume / open-interest change / taker-side imbalance add
// out-of-sample information beyond (A) the model probability and (B) model + Kalshi mid?  Day-blocked 5-fold cross-validation, logistic.
// Inputs: rows.json, oos_sel_3000.json (walk-forward model probs), kalshi.json (1-min candles with volume & OI), trades.json (taker side per minute, optional).
const fs = require('fs'); const { fit, predict, ll } = require('./lib');
const { meta } = JSON.parse(fs.readFileSync('rows.json')); const pk = JSON.parse(fs.readFileSync('oos_sel_3000.json')).P.sel; const K = JSON.parse(fs.readFileSync('kalshi.json'));
let T = {}; try { T = JSON.parse(fs.readFileSync('trades.json')); } catch (e) { }
const idx = new Map(); for (let i = 0; i < meta.C.length; i++) if (pk[i] != null) idx.set(meta.C[i] + ':' + meta.e[i], i);
const lg = p => { p = Math.min(0.995, Math.max(0.005, p)); return Math.log(p / (1 - p)); };
const R = [];
for (const [tk, m] of Object.entries(K)) { if (!m.c || !m.result || !m.c.length || m.c[0].length < 6) continue; const y = m.result === 'yes' ? 1 : 0; const cm = new Map(m.c.map(c => [c[0], c])); const tm = T[tk] ? new Map(T[tk].map(r => [r[0], r])) : null;
  for (let e = 1; e <= 14; e++) { const i = idx.get(m.close + ':' + e); if (i == null) continue; const tf = m.close - 900 + 60 * e, q = cm.get(tf); if (!q) continue; const [, b, a] = q; if (!(b > 0 && a > 0 && a < 1 && a - b <= 0.1)) continue;
    let v5 = 0, vAll = 0; for (let j = 0; j <= 14; j++) { const c = cm.get(tf - 60 * j); if (!c) continue; if (j < 5) v5 += c[4]; if (tf - 60 * j > m.close - 900) vAll += c[4]; }
    const c5 = cm.get(tf - 300); const oi = q[5], oi5 = c5 ? c5[5] : null, mid = (a + b) / 2, mid5 = c5 && c5[1] > 0 && c5[2] > 0 ? (c5[1] + c5[2]) / 2 : mid;
    const r = { tk, day: Math.floor(m.close / 86400), y, e, lp: lg(pk[i]), lm: lg(mid), kv5: Math.log1p(v5), kvAll: Math.log1p(vAll), doi5: oi5 != null ? (oi - oi5) / (oi5 + 100) : 0, dmid5: mid - mid5 };
    if (tm) { let ys = 0, ns = 0, ya = 0, na = 0, n5 = 0; for (const [t, row] of tm) { if (t > tf) continue; ya += row[1]; na += row[2]; if (t > tf - 300) { ys += row[1]; ns += row[2]; n5 += row[3]; } } r.ti5 = ys + ns > 0 ? (ys - ns) / (ys + ns) : 0; r.tiAll = ya + na > 0 ? (ya - na) / (ya + na) : 0; r.tn5 = Math.log1p(n5); }
    R.push(r); } }
const days = [...new Set(R.map(r => r.day))].sort(); console.log('rows', R.length, 'days', days.length, 'with trades', R.filter(r => r.ti5 != null).length);
function cv(rows, feats) { const y = Uint8Array.from(rows.map(r => r.y)); const cols = feats.map(f => Float64Array.from(rows.map(r => r[f]))); const p = new Float64Array(rows.length); const dl = [...new Set(rows.map(r => r.day))].sort();
  for (let k = 0; k < 5; k++) { const te = new Set(dl.filter((d, j) => j % 5 === k)); const tr = [], ts = []; rows.forEach((r, j) => (te.has(r.day) ? ts : tr).push(j)); const m = fit(cols, y, tr, 1, []); for (const j of ts) p[j] = predict(m, cols, j); } return p; }
function cmp(rows, base, add, label) { const p0 = cv(rows, base), p1 = cv(rows, base.concat(add)); const dm = new Map(); let s0 = 0, s1 = 0;
  rows.forEach((r, j) => { const a = ll(p0[j], r.y), b = ll(p1[j], r.y); s0 += a; s1 += b; const x = dm.get(r.day) || [0, 0]; x[0] += b - a; x[1]++; dm.set(r.day, x); });
  const v = [...dm.values()]; let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647; const bs = []; for (let i = 0; i < 1000; i++) { let a = 0, c = 0; for (let j = 0; j < v.length; j++) { const x = v[Math.floor(rnd() * v.length)]; a += x[0]; c += x[1]; } bs.push(a / c); } bs.sort((a, b) => a - b);
  const o = { label, n: rows.length, days: v.length, base: s0 / rows.length, with: s1 / rows.length, d: (s1 - s0) / rows.length, ci: [bs[25], bs[974]] };
  console.log(label.padEnd(44), 'n', o.n, 'base', o.base.toFixed(5), 'with', o.with.toFixed(5), 'delta x1e4', (o.d * 1e4).toFixed(2), 'CI', (o.ci[0] * 1e4).toFixed(2), '..', (o.ci[1] * 1e4).toFixed(2)); return o; }
const out = { rows: R.length, days: days.length, tests: [] };
const VOL = ['kv5', 'kvAll', 'doi5'];
out.tests.push(cmp(R, ['lp'], VOL, 'model + Kalshi volume/OI'));
out.tests.push(cmp(R, ['lp', 'lm'], VOL, 'model+mid + Kalshi volume/OI'));
out.tests.push(cmp(R, ['lp', 'lm'], ['dmid5'], 'model+mid + Kalshi 5-min price change'));
const RT = R.filter(r => r.ti5 != null);
if (RT.length > 1000) { out.trDays = new Set(RT.map(r => r.day)).size; out.tests.push(cmp(RT, ['lp'], ['ti5', 'tiAll', 'tn5'], 'model + taker imbalance (trades)')); out.tests.push(cmp(RT, ['lp', 'lm'], ['ti5', 'tiAll', 'tn5'], 'model+mid + taker imbalance (trades)')); }
out.tests.push(cmp(R, ['lp'], ['lm'], 'model + Kalshi mid (reference)'));
fs.writeFileSync('flow.json', JSON.stringify(out, null, 1));
