// Single pooled model across all minutes (with minute interactions on the vol-band term) vs per-minute models, same walk-forward.
const fs = require('fs'); const { KB, fit, predict, ll } = require('./lib'); const MM = KB.MM;
const SEL = ['lv', 'vr', 'lvvr', ...MM.GROUPS.mom, ...MM.GROUPS.ema, ...MM.GROUPS.prev, ...MM.GROUPS.poly];
const { cols: rc, meta } = JSON.parse(fs.readFileSync('rows.json')); const n = meta.C.length, C = meta.C, E = meta.e, y = Uint8Array.from(meta.up);
const base = SEL.map(id => Float64Array.from(rc[id]));
const lvE = Float64Array.from(rc.lv, (v, i) => v * E[i] / 14), lvE2 = Float64Array.from(rc.lv, (v, i) => v * (E[i] / 14) ** 2), eT = Float64Array.from(E, e => e / 14);
const colsP = [...base, lvE, lvE2, eT];
const o = JSON.parse(fs.readFileSync('oos_sel_3000.json')).P;
const folds = []; for (let s = C[0] + 60 * 86400; s <= C[n - 1]; s += 30 * 86400) folds.push([s, s + 30 * 86400]);
const pP = new Float64Array(n).fill(NaN), all = [...Array(n).keys()];
for (const [a, b] of folds) { const tr = all.filter(i => C[i] <= a), te = all.filter(i => C[i] > a && C[i] <= b); if (!te.length) continue; const m = fit(colsP, y, tr, 3000, [0, SEL.length, SEL.length + 1]); for (const i of te) pP[i] = predict(m, colsP, i); }
let s1 = 0, s2 = 0, m = 0; const per = {}; for (let i = 0; i < n; i++) { if (!isFinite(pP[i]) || o.sel[i] == null) continue; const a = ll(pP[i], y[i]), b = ll(o.sel[i], y[i]); s1 += a; s2 += b; m++; const q = per[E[i]] || (per[E[i]] = [0, 0, 0]); q[0] += a; q[1] += b; q[2]++; }
console.log('pooled', (s1 / m).toFixed(5), 'per-minute', (s2 / m).toFixed(5), 'n', m); console.log(Object.entries(per).map(([e, q]) => e + ':' + ((q[0] - q[1]) / q[2] * 1e4).toFixed(1)).join(' '));
fs.writeFileSync('pooled.json', JSON.stringify({ pooled: s1 / m, perMinute: s2 / m, n: m, byE: Object.fromEntries(Object.entries(per).map(([e, q]) => [e, { pooled: q[0] / q[2], perMinute: q[1] / q[2], n: q[2] }])) }));
let s3 = 0, m3 = 0, pe = {}; for (let i = 0; i < n; i++) { if (!isFinite(pP[i]) || o.sel[i] == null) continue; const lg = x => Math.log(x / (1 - x)), p = 1 / (1 + Math.exp(-(lg(pP[i]) + lg(o.sel[i])) / 2)); const v = ll(p, y[i]); s3 += v; m3++; } console.log("avg", (s3 / m3).toFixed(5));
{ const d = new Map(); for (let i = 0; i < n; i++) { if (!isFinite(pP[i]) || o.sel[i] == null) continue; const lg = x => Math.log(x / (1 - x)), p = 1 / (1 + Math.exp(-(lg(pP[i]) + lg(o.sel[i])) / 2)); const k = Math.floor(C[i] / 86400), a = d.get(k) || [0, 0]; a[0] += ll(o.sel[i], y[i]) - ll(p, y[i]); a[1]++; d.set(k, a); }
  const v = [...d.values()]; let seed = 5; const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647, bs = []; for (let b = 0; b < 2000; b++) { let s = 0, c = 0; for (let j = 0; j < v.length; j++) { const x = v[Math.floor(r() * v.length)]; s += x[0]; c += x[1]; } bs.push(s / c); } bs.sort((a, b) => a - b); console.log('blend gain CI x1e4', (bs[50] * 1e4).toFixed(2), (bs[1949] * 1e4).toFixed(2)); }

{ const d = new Map(); let s3 = 0, m3 = 0; for (let i = 0; i < n; i++) { if (!isFinite(pP[i]) || o.sel[i] == null) continue; const lg = x => Math.log(x / (1 - x)), p = 1 / (1 + Math.exp(-(lg(pP[i]) + lg(o.sel[i])) / 2)); s3 += ll(p, y[i]); m3++; const k = Math.floor(C[i] / 86400), a = d.get(k) || [0, 0]; a[0] += ll(o.sel[i], y[i]) - ll(p, y[i]); a[1]++; d.set(k, a); }
  const v = [...d.values()]; let seed = 5; const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647, bs = []; for (let b = 0; b < 2000; b++) { let s = 0, c = 0; for (let j = 0; j < v.length; j++) { const x = v[Math.floor(r() * v.length)]; s += x[0]; c += x[1]; } bs.push(s / c); } bs.sort((a, b) => a - b);
  const J = JSON.parse(fs.readFileSync('pooled.json')); J.blend = s3 / m3; J.blendCI = [bs[50], bs[1949]]; fs.writeFileSync('pooled.json', JSON.stringify(J)); console.log('blend', J.blend.toFixed(5), J.blendCI); }
