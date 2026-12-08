// Regime-specific models vs the global model, same walk-forward (expanding window, 30-day refits), shrinkage toward the global fit.
const fs = require('fs'); const { KB, fit, ll } = require('./lib'); const MM = KB.MM;
const SEL = ['lv', 'vr', 'lvvr', ...MM.GROUPS.mom, ...MM.GROUPS.ema, ...MM.GROUPS.prev, ...MM.GROUPS.poly], LG = 3000;
const ES = (process.env.ES || '0,1,5,10,14').split(',').map(Number), LAMS = (process.env.LAMS || '100,1000,10000').split(',').map(Number);
const { cols: rc, meta } = JSON.parse(fs.readFileSync('rows.json')); const n = meta.C.length;
const cols = SEL.map(id => Float64Array.from(rc[id])), y = Uint8Array.from(meta.up), C = meta.C, E = meta.e, TY = meta.type, SG = Float64Array.from(meta.sig);
const k = SEL.length;
// ridge logistic in a FIXED standardization (mu, sd) with penalty lam*(b - prior)^2 on every coefficient incl. intercept
function fitPrior(idx, mu, sd, prior, lam) {
  const p = k + 1, b = Float64Array.from([prior.b0, ...prior.beta]), pr = b.slice(), n2 = idx.length, Z = new Float64Array(n2 * p);
  for (let r = 0; r < n2; r++) { const i = idx[r]; Z[r * p] = 1; for (let j = 0; j < k; j++) Z[r * p + j + 1] = (cols[j][i] - mu[j]) / sd[j]; }
  for (let it = 0; it < 25; it++) { const g = new Float64Array(p), H = new Float64Array(p * p);
    for (let r = 0; r < n2; r++) { let eta = 0; const o = r * p; for (let j = 0; j < p; j++) eta += b[j] * Z[o + j]; const q = 1 / (1 + Math.exp(-eta)), w = Math.max(1e-6, q * (1 - q)), res = y[idx[r]] - q;
      for (let j = 0; j < p; j++) { const zj = Z[o + j]; g[j] += zj * res; const wz = w * zj; for (let l = j; l < p; l++) H[j * p + l] += wz * Z[o + l]; } }
    for (let j = 0; j < p; j++) { for (let l = 0; l < j; l++) H[j * p + l] = H[l * p + j]; g[j] -= lam * (b[j] - pr[j]); H[j * p + j] += lam; }
    const A = []; for (let j = 0; j < p; j++) A.push(Array.from(H.subarray(j * p, j * p + p))); const d = KB.U.solve(A, Array.from(g)); if (!d) break;
    let mx = 0; for (let j = 0; j < p; j++) { b[j] += d[j]; mx = Math.max(mx, Math.abs(d[j])); } if (mx < 1e-7) break; }
  return { b0: b[0], beta: Array.from(b.subarray(1)), mu, sd };
}
const pred = (m, i) => { let eta = m.b0; for (let j = 0; j < k; j++) eta += m.beta[j] * (cols[j][i] - m.mu[j]) / m.sd[j]; return 1 / (1 + Math.exp(-eta)); };
const minC = C[0], maxC = C[n - 1]; const folds = []; for (let s = minC + 60 * 86400; s <= maxC; s += 30 * 86400) folds.push([s, Math.min(maxC + 1, s + 30 * 86400)]);
const byE = Array.from({ length: 15 }, () => []); for (let i = 0; i < n; i++) byE[E[i]].push(i);
const TYPES = ['steady', 'variable', 'rising', 'declining', 'lrc', 'dc'];
const P = { global: new Float64Array(n).fill(NaN) }; const keys = [];
for (const L of LAMS) for (const s of ['type', 'vol', 'typevol']) { P[s + '@' + L] = new Float64Array(n).fill(NaN); keys.push(s + '@' + L); }
const t0 = Date.now(), volCut = {};
for (const e of ES) {
  for (const [a, b] of folds) {
    const tr = byE[e].filter(i => C[i] <= a), te = byE[e].filter(i => C[i] > a && C[i] <= b); if (!te.length) continue;
    const g = fit(cols, y, tr, LG, [0]); for (const i of te) P.global[i] = pred(g, i);
    // vol terciles of the 60-min realized vol, cut points from the training rows only
    const sv = tr.map(i => SG[i]).sort((x, z) => x - z), c1 = sv[Math.floor(sv.length / 3)], c2 = sv[Math.floor(2 * sv.length / 3)]; volCut[e] = [c1, c2];
    const vb = i => SG[i] < c1 ? 0 : SG[i] < c2 ? 1 : 2;
    for (const L of LAMS) {
      const mt = {}; for (const t of TYPES) { const r = tr.filter(i => TY[i] === t); mt[t] = r.length > 200 ? fitPrior(r, g.mu, g.sd, g, L) : g; }
      const mv = [0, 1, 2].map(v => fitPrior(tr.filter(i => vb(i) === v), g.mu, g.sd, g, L));
      const mtv = {}; for (const t of TYPES) for (const v of [0, 1, 2]) { const r = tr.filter(i => TY[i] === t && vb(i) === v); mtv[t + v] = r.length > 200 ? fitPrior(r, g.mu, g.sd, mt[t], L) : mt[t]; }
      for (const i of te) { const t = TY[i]; P['type@' + L][i] = pred(mt[t] || g, i); P['vol@' + L][i] = pred(mv[vb(i)], i); P['typevol@' + L][i] = pred(mtv[t + vb(i)] || mt[t] || g, i); }
    }
  }
  console.error('e', e, ((Date.now() - t0) / 1000).toFixed(0) + 's');
}
function met(key, f) { let s = 0, br = 0, m = 0; for (let i = 0; i < n; i++) { const p = P[key][i]; if (!isFinite(p) || !isFinite(P.global[i]) || !f(i)) continue; s += ll(p, y[i]); br += (p - y[i]) ** 2; m++; } return { ll: s / m, brier: br / m, n: m }; }
const out = { ES, LAMS, overall: {}, byType: {}, byE: {} };
for (const kk of ['global', ...keys]) { out.overall[kk] = met(kk, () => true); out.byE[kk] = Object.fromEntries(ES.map(e => [e, met(kk, i => E[i] === e)])); out.byType[kk] = Object.fromEntries(TYPES.map(t => [t, met(kk, i => TY[i] === t)])); }
fs.writeFileSync('regimes.json', JSON.stringify(out, null, 1));
fs.writeFileSync('regimes_oos.json', JSON.stringify(Object.fromEntries(Object.entries(P).map(([kk, v]) => [kk, Array.from(v, x => isFinite(x) ? +x.toFixed(5) : null)]))));
const G = out.overall.global; console.log('model'.padEnd(16), 'LL', 'Brier', ' dLL x1e4 | by e dLL x1e4');
for (const kk of ['global', ...keys]) { const o = out.overall[kk]; console.log(kk.padEnd(16), o.ll.toFixed(5), o.brier.toFixed(5), ((o.ll - G.ll) * 1e4).toFixed(2).padStart(7), ' |', ES.map(e => ((out.byE[kk][e].ll - out.byE.global[e].ll) * 1e4).toFixed(1).padStart(6)).join('')); }
console.log('\nby type dLL x1e4 vs global (n):'); for (const t of TYPES) console.log(t.padEnd(10), out.byType.global[t].n, keys.map(kk => kk + ' ' + ((out.byType[kk][t].ll - out.byType.global[t].ll) * 1e4).toFixed(1)).join('  '));
