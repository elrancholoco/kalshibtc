// Walk-forward test of extra feature groups (longer-term trend, volume) on top of the shipped selection. Same folds as evaluate.js.
// Out: oosx.json {P:{cfg:[p...]}} and printed log-loss deltas with 95% bootstrap CI by day.
const fs = require('fs'); const { KB, fit, predict, ll } = require('./lib'); const MM = KB.MM, MX = KB.MX;
const LAMBDA = +process.env.LAMBDA || 3000;
const { cols: rc, meta } = JSON.parse(fs.readFileSync('rows.json')); const xc = JSON.parse(fs.readFileSync('extra.json')).cols;
const n = meta.C.length, cols = {}; for (const id of Object.keys(rc)) cols[id] = Float64Array.from(rc[id]); for (const id of MX.IDS) cols[id] = Float64Array.from(xc[id]);
const y = Uint8Array.from(meta.up), C = meta.C, E = meta.e;
const minC = C[0], maxC = C[n - 1], WARM = 60 * 86400, STEP = 30 * 86400;
const folds = []; for (let s = minC + WARM; s <= maxC; s += STEP) folds.push([s, Math.min(maxC + 1, s + STEP)]);
const byE = Array.from({ length: 15 }, () => []); for (let i = 0; i < n; i++) byE[E[i]].push(i);
const SEL = (process.env.BASE || 'lv,vr,lvvr,m1,m5,m15,m30,m60,ema15,cross,e60s,pb1,pb2,streak,lin30,q60').split(',');
const G = MX.GROUPS; const configs = { base: SEL };
for (const g of Object.keys(G)) configs['+' + g] = SEL.concat(G[g]);
configs['+trendAll'] = SEL.concat(G.trend, G.tema); configs['+volAll'] = SEL.concat(G.vlev, G.vflow); configs['+all'] = SEL.concat(MX.IDS);
if (process.env.EXTRA) for (const s of process.env.EXTRA.split(';')) { const [k, v] = s.split('='); configs[k] = SEL.concat(v.split(',')); }
if (process.env.ONLY) for (const k of Object.keys(configs)) if (!process.env.ONLY.split(',').includes(k)) delete configs[k];
const P = {}; for (const k of Object.keys(configs)) P[k] = new Float64Array(n).fill(NaN);
const t0 = Date.now();
for (let e = 0; e <= 14; e++) { const rows = byE[e];
  for (const [a, b] of folds) { const tr = rows.filter(i => C[i] <= a), te = rows.filter(i => C[i] > a && C[i] <= b); if (!te.length || tr.length < 1000) continue;
    for (const [k, ids] of Object.entries(configs)) { const cc = ids.map(id => cols[id]); const m = fit(cc, y, tr, LAMBDA, [0]); for (const i of te) P[k][i] = predict(m, cc, i); } }
  console.error('e', e, ((Date.now() - t0) / 1000).toFixed(0) + 's'); }
const day = i => Math.floor(C[i] / 86400); const ok = []; for (let i = 0; i < n; i++) if (isFinite(P.base[i])) ok.push(i);
const res = {};
for (const k of Object.keys(P)) { const dm = new Map(); let s = 0, sb = 0, br = 0;
  for (const i of ok) { const d = ll(P[k][i], y[i]) - ll(P.base[i], y[i]); s += ll(P[k][i], y[i]); sb += ll(P.base[i], y[i]); br += (P[k][i] - y[i]) ** 2; const a = dm.get(day(i)) || [0, 0]; a[0] += d; a[1]++; dm.set(day(i), a); }
  const v = [...dm.values()]; let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647; const bs = [];
  for (let r = 0; r < 1000; r++) { let a = 0, c = 0; for (let j = 0; j < v.length; j++) { const x = v[Math.floor(rnd() * v.length)]; a += x[0]; c += x[1]; } bs.push(a / c); } bs.sort((a, b) => a - b);
  res[k] = { ll: s / ok.length, brier: br / ok.length, dvsBase: (s - sb) / ok.length, ci: [bs[25], bs[974]], n: ok.length };
  console.log(k.padEnd(11), 'll', res[k].ll.toFixed(5), 'brier', res[k].brier.toFixed(5), 'delta x1e4', (res[k].dvsBase * 1e4).toFixed(2), 'CI', (bs[25] * 1e4).toFixed(2), '..', (bs[974] * 1e4).toFixed(2)); }
fs.writeFileSync(process.env.OUT || 'oosx.json', JSON.stringify({ P: Object.fromEntries(Object.entries(P).map(([k, v]) => [k, Array.from(v, x => isFinite(x) ? +x.toFixed(5) : null)])), res, LAMBDA }));
