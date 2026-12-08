const fs = require('fs'); const { KB, ll } = require('./lib'); const U = KB.U;
const OOS = process.argv[2] || 'oos_sel_3000.json';
const { meta } = JSON.parse(fs.readFileSync('rows.json')); const o = JSON.parse(fs.readFileSync(OOS)).P;
const n = meta.C.length, y = meta.up, E = meta.e, C = meta.C, TY = meta.type;
const ex = JSON.parse(fs.readFileSync('existing.json')); const K = JSON.parse(fs.readFileSync('kalshi.json'));
const ok = i => o.sel[i] != null;
function met(get, filt) { let s = 0, br = 0, ac = 0, m = 0; for (let i = 0; i < n; i++) { if (!ok(i) || !filt(i)) continue; const p = get(i); if (p == null) continue; s += ll(p, y[i]); br += (p - y[i]) ** 2; ac += (p >= 0.5) === (y[i] === 1) ? 1 : 0; m++; } return { ll: +(s / m).toFixed(4), brier: +(br / m).toFixed(4), acc: +(ac / m * 100).toFixed(1), n: m }; }
const R = { generated: new Date().toISOString() };
let first = Infinity, last = 0; for (let i = 0; i < n; i++) { if (ok(i) && C[i] < first) first = C[i]; if (C[i] > last) last = C[i]; }
R.window = { from: first, to: last, days: Math.round((last - first) / 86400) };
const models = { coin: i => 0.5, volraw: i => o.volraw[i], volcal: i => o.volcal[i], model: i => o.sel[i] };
R.byE = {}; for (const e of [0, 1, 5, 10, 14, 'all']) { R.byE[e] = {}; for (const [k, g] of Object.entries(models)) R.byE[e][k] = met(g, i => e === 'all' ? true : E[i] === e); }
// day-block bootstrap of LL improvement (model vs volraw, model vs volcal), pooled e
const days = new Map(); for (let i = 0; i < n; i++) if (ok(i)) { const d = Math.floor(C[i] / 86400); const a = days.get(d) || [0, 0, 0]; a[0] += ll(o.volraw[i], y[i]) - ll(o.sel[i], y[i]); a[1] += ll(o.volcal[i], y[i]) - ll(o.sel[i], y[i]); a[2]++; days.set(d, a); }
const dv = [...days.values()]; function boot(j) { const res = []; let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647; for (let b = 0; b < 2000; b++) { let s = 0, c = 0; for (let k = 0; k < dv.length; k++) { const x = dv[Math.floor(rnd() * dv.length)]; s += x[j]; c += x[2]; } res.push(s / c); } res.sort((a, b) => a - b); return [res[50], res[1949]]; }
R.gainCI = { vsVolraw: { mean: dv.reduce((a, x) => a + x[0], 0) / dv.reduce((a, x) => a + x[2], 0), ci95: boot(0) }, vsVolcal: { mean: dv.reduce((a, x) => a + x[1], 0) / dv.reduce((a, x) => a + x[2], 0), ci95: boot(1) } };
// by market type (pooled e 0..14)
R.byType = {}; for (const t of ['steady', 'variable', 'rising', 'declining', 'lrc', 'dc']) { R.byType[t] = {}; for (const k of ['volraw', 'volcal', 'model']) R.byType[t][k] = met(models[k], i => TY[i] === t); R.byType[t].e0 = met(models.model, i => TY[i] === t && E[i] === 0); R.byType[t].e0vol = met(models.volcal, i => TY[i] === t && E[i] === 0); }
// calibration bins (pooled)
R.calib = Array.from({ length: 10 }, (_, b) => ({ lo: b / 10, n: 0, p: 0, y: 0 })); for (let i = 0; i < n; i++) if (ok(i)) { const b = Math.min(9, Math.floor(o.sel[i] * 10)); R.calib[b].n++; R.calib[b].p += o.sel[i]; R.calib[b].y += y[i]; } R.calib.forEach(b => { b.p = b.n ? +(b.p / b.n).toFixed(3) : null; b.y = b.n ? +(b.y / b.n).toFixed(3) : null; });
// existing ensemble on its last 30 days (elapsed 1/5/10)
R.existing = {}; for (const e of [1, 5, 10]) { const keys = Object.keys(ex).filter(k => +k.split(':')[1] === e); const set = new Set(keys.map(k => +k.split(':')[0])); const idx = []; for (let i = 0; i < n; i++) if (ok(i) && E[i] === e && set.has(C[i])) idx.push(i);
  const m = (f) => { let s = 0, a = 0; for (const i of idx) { const p = f(i); s += ll(p, y[i]); a += (p >= .5) === (y[i] === 1); } return { ll: +(s / idx.length).toFixed(4), acc: +(a / idx.length * 100).toFixed(1), n: idx.length }; };
  R.existing[e] = { existing: m(i => ex[C[i] + ':' + e][0]), model: m(i => o.sel[i]), volraw: m(i => o.volraw[i]) }; }
// rating levels from OOS confidence
const LV = [{ r: 1, min: 0 }, { r: 2, min: 0.55 }, { r: 3, min: 0.65 }, { r: 4, min: 0.8 }, { r: 5, min: 0.92 }];
const rateOf = p => { const c = Math.max(p, 1 - p); let r = 1; for (const L of LV) if (c >= L.min) r = L.r; return r; };
R.rating = LV.map(L => ({ ...L, n: 0, hit: 0, conf: 0 })); for (let i = 0; i < n; i++) if (ok(i)) { const p = o.sel[i], r = rateOf(p), L = R.rating[r - 1]; L.n++; L.conf += Math.max(p, 1 - p); L.hit += (p >= 0.5) === (y[i] === 1) ? 1 : 0; }
R.rating.forEach(L => { L.hitRate = +(L.hit / L.n).toFixed(4); L.conf = +(L.conf / L.n).toFixed(4); L.share = +(L.n / R.byE.all.model.n).toFixed(4); });
// rating by elapsed
R.ratingByE = {}; for (const e of [0, 1, 5, 10, 14]) { R.ratingByE[e] = LV.map(L => ({ r: L.r, n: 0, hit: 0 })); for (let i = 0; i < n; i++) if (ok(i) && E[i] === e) { const p = o.sel[i], x = R.ratingByE[e][rateOf(p) - 1]; x.n++; x.hit += (p >= .5) === (y[i] === 1); } }
// ---- Kalshi comparison ----
const idxCE = new Map(); for (let i = 0; i < n; i++) if (ok(i)) idxCE.set(C[i] + ':' + E[i], i);
const fee = p => U.takerFeePerContract(p, 100, 1);
const kq = []; let agree = 0, tot = 0;
for (const [tk, m] of Object.entries(K)) { if (!m.c || !m.result) continue; const yk = m.result === 'yes' ? 1 : 0;
  const i0 = idxCE.get(m.close + ':0'); if (i0 != null) { tot++; if (y[i0] === yk) agree++; }
  const qm = new Map(m.c.map(c => [c[0], c]));
  for (let e = 0; e <= 14; e++) { const i = idxCE.get(m.close + ':' + e); if (i == null) continue; const q = qm.get(m.close - 900 + 60 * e); if (!q) continue; const [, bid, ask] = q; if (!(bid > 0 && ask > 0 && ask < 1 && ask - bid <= 0.1)) continue;
    kq.push({ e, i, yk, bid, ask, mid: (bid + ask) / 2 }); } }
R.kalshi = { markets: Object.keys(K).length, proxyAgree: +(agree / tot * 100).toFixed(2), proxyN: tot, byE: {}, bets: {} };
for (const e of [0, 1, 5, 10, 14, 'all']) { const sub = kq.filter(x => e === 'all' || x.e === e); if (!sub.length) continue; const f = g => { let s = 0, a = 0; for (const x of sub) { const p = g(x); s += ll(p, x.yk); a += (p >= .5) === (x.yk === 1); } return { ll: +(s / sub.length).toFixed(4), acc: +(a / sub.length * 100).toFixed(1) }; };
  R.kalshi.byE[e] = { n: sub.length, market: f(x => Math.min(0.99, Math.max(0.01, x.mid))), model: f(x => o.sel[x.i]), volraw: f(x => o.volraw[x.i]) }; }
for (const [name, g] of [['model', x => o.sel[x.i]], ['volraw', x => o.volraw[x.i]]]) for (const thr of [0, 0.02, 0.05, 0.1]) { let nb = 0, pnl = 0, cost = 0, w = 0;
  for (const x of kq) { if (x.e < 1) continue; const p = g(x); const eY = p - x.ask - fee(x.ask), noAsk = 1 - x.bid, eN = (1 - p) - noAsk - fee(noAsk);
    if (eY > thr && eY >= eN) { nb++; const c = x.ask + fee(x.ask); cost += c; pnl += x.yk - c; w += x.yk; } else if (eN > thr) { nb++; const c = noAsk + fee(noAsk); cost += c; pnl += (1 - x.yk) - c; w += 1 - x.yk; } }
  R.kalshi.bets[name + '@' + thr] = { bets: nb, winRate: nb ? +(w / nb * 100).toFixed(1) : null, pnlPerBet: nb ? +(pnl / nb).toFixed(4) : null, roi: cost ? +(pnl / cost * 100).toFixed(2) : null }; }
// Kalshi ratings vs market: by rating, realized hit and avg price of the side
R.kalshi.byRating = [1, 2, 3, 4, 5].map(r => { const sub = kq.filter(x => x.e >= 1 && rateOf(o.sel[x.i]) === r); let hit = 0, px = 0; for (const x of sub) { const up = o.sel[x.i] >= .5; hit += up ? x.yk : 1 - x.yk; px += up ? x.ask : 1 - x.bid; } return { r, n: sub.length, hit: sub.length ? +(hit / sub.length).toFixed(4) : null, avgAsk: sub.length ? +(px / sub.length).toFixed(4) : null }; });
fs.writeFileSync('results.json', JSON.stringify(R, null, 1)); console.log(JSON.stringify(R, null, 1));
