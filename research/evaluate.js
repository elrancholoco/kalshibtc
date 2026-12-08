// Walk-forward evaluation: expanding window, refit every 30 days, test on the next 30 days (no lookahead).
const fs = require('fs'); const { KB, fit, predict, ll } = require('./lib'); const MM = KB.MM;
const LAMBDA = +process.env.LAMBDA || 10;
const { cols: rc, meta } = JSON.parse(fs.readFileSync('rows.json'));
const n = meta.C.length, cols = {}; for (const id of MM.ALL) cols[id] = Float64Array.from(rc[id]);
const y = Uint8Array.from(meta.up), C = meta.C, E = meta.e;
const minC = C[0], maxC = C[n - 1], WARM = 60 * 86400, STEP = 30 * 86400;
const folds = []; for (let s = minC + WARM; s <= maxC; s += STEP) folds.push([s, Math.min(maxC + 1, s + STEP)]);
const byE = Array.from({ length: 15 }, () => []); for (let i = 0; i < n; i++) byE[E[i]].push(i);
const groups = Object.keys(MM.GROUPS);
const configs = { volcal: ['lv'], full: MM.ALL };
for (const g of groups) if (g !== 'vol') configs['-' + g] = MM.ALL.filter(id => !MM.GROUPS[g].includes(id));
configs['-volx'] = MM.ALL.filter(id => id !== 'vr' && id !== 'lvvr');
for (const g of groups) if (g !== 'vol') configs['+' + g] = ['lv'].concat(MM.GROUPS[g]);
configs['+volx'] = ['lv', 'vr', 'lvvr'];
if (process.env.SEL) configs.sel = ['lv'].concat(process.env.SEL.split(',').flatMap(g => g === 'volx' ? ['vr', 'lvvr'] : MM.GROUPS[g]));
const ABL_E = new Set([0, 1, 5, 10, 14]);
if (process.env.ONLY_SEL) for (const k of Object.keys(configs)) if (!['volcal', 'sel', 'full'].includes(k)) delete configs[k];
const P = {}; for (const k of Object.keys(configs)) P[k] = new Float64Array(n).fill(NaN);
const t0 = Date.now();
for (let e = 0; e <= 14; e++) {
  const rows = byE[e];
  for (const [a, b] of folds) {
    const tr = rows.filter(i => C[i] <= a), te = rows.filter(i => C[i] > a && C[i] <= b); if (!te.length || tr.length < 1000) continue;
    for (const [k, ids] of Object.entries(configs)) {
      if (!ABL_E.has(e) && k !== 'full' && k !== 'volcal' && k !== 'sel') continue;
      const m = fit(ids.map(id => cols[id]), y, tr, LAMBDA, [ids.indexOf('lv')]), cc = ids.map(id => cols[id]);
      for (const i of te) P[k][i] = predict(m, cc, i);
    }
  }
  console.error('e', e, ((Date.now() - t0) / 1000).toFixed(0) + 's');
}
// vol raw = Phi(zd)
P.volraw = new Float64Array(n); for (let i = 0; i < n; i++) P.volraw[i] = 1 / (1 + Math.exp(-cols.lv[i]));
P.coin = new Float64Array(n).fill(0.5);
fs.writeFileSync('oos.json', JSON.stringify({ P: Object.fromEntries(Object.entries(P).map(([k, v]) => [k, Array.from(v, x => isFinite(x) ? +x.toFixed(5) : null)])), folds, LAMBDA }));
// summary
function met(key, filt) { let s = 0, br = 0, ac = 0, m = 0; for (let i = 0; i < n; i++) { const p = P[key][i]; if (!isFinite(p) || !isFinite(P.full[i]) || !filt(i)) continue; s += ll(p, y[i]); br += (p - y[i]) ** 2; ac += (p >= 0.5) === (y[i] === 1) ? 1 : 0; m++; } return { ll: s / m, brier: br / m, acc: ac / m, n: m }; }
const out = {};
for (const e of [0, 1, 5, 10, 14]) { out[e] = {}; for (const k of Object.keys(P)) { if (!ABL_E.has(e) && !['full', 'volcal', 'volraw', 'coin'].includes(k)) continue; out[e][k] = met(k, i => E[i] === e); } }
const ES = [0, 1, 5, 10, 14]; for (const k of Object.keys(P)) { let s = 0; for (const e of ES) s += out[e][k].ll; out.tot = out.tot || {}; out.tot[k] = s; }
console.log('LAMBDA', LAMBDA, ' log loss by elapsed minute (OOS), then delta vs volcal x1e4 (negative = better)');
for (const k of Object.keys(P)) { const v = ES.map(e => out[e][k]); console.log(k.padEnd(9), v.map(x => x.ll.toFixed(4)).join(' '), ' |', v.map((x, j) => ((x.ll - out[ES[j]].volcal.ll) * 1e4).toFixed(1).padStart(6)).join(''), ' acc', v.map(x => (x.acc * 100).toFixed(1)).join(' '), ' sumD', ((out.tot[k] - out.tot.volcal) * 1e4).toFixed(1)); }
