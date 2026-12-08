// Held-out comparison: shipped coefficients (js/m15coef.js) vs a challenger refit on all blocks that closed BEFORE shipped.trainedThrough,
// scored on blocks closing after trainedThrough (only those are out-of-sample for the shipped model). If there are fewer than MIN_DAYS of
// such blocks, extend the test window back to MIN_DAYS and flag that it partly overlaps the shipped training data.
const fs = require('fs'), vm = require('vm'); const { KB, fit, ll } = require('./lib'); const MM = KB.MM;
const DATA = process.cwd(), REPO = require('path').join(__dirname, '..');
vm.runInThisContext(fs.readFileSync(REPO + '/js/m15coef.js', 'utf8')); const SHIP = KB.M15COEF;
const SEL = ['lv', 'vr', 'lvvr', ...MM.GROUPS.mom, ...MM.GROUPS.ema, ...MM.GROUPS.prev, ...MM.GROUPS.poly], LAMBDA = 3000, MIN_DAYS = +(process.env.MIN_DAYS || 14);
const { cols: rc, meta } = JSON.parse(fs.readFileSync(DATA + '/rows.json')); const n = meta.C.length;
const cols = SEL.map(id => Float64Array.from(rc[id])), y = Uint8Array.from(meta.up), C = meta.C, E = meta.e;
const trainedThrough = (SHIP.meta && SHIP.meta.trainedThrough) || SHIP.trainTo, last = Math.max(...C.slice(-50));
let testFrom = trainedThrough; const freshDays = (last - testFrom) / 86400; const overlap = freshDays < MIN_DAYS;
if (overlap) testFrom = last - MIN_DAYS * 86400;
const byE = Array.from({ length: 15 }, () => []); for (let i = 0; i < n; i++) byE[E[i]].push(i);
const pNew = new Float64Array(n).fill(NaN), pShip = new Float64Array(n).fill(NaN);
const shipScore = (m, i) => { let eta = m.b0; m.ids.forEach((id, j) => { const k = SEL.indexOf(id); eta += m.beta[j] * (cols[k][i] - m.mu[j]) / m.sd[j]; }); return 1 / (1 + Math.exp(-eta)); };
for (let e = 0; e <= 14; e++) {
  const tr = byE[e].filter(i => C[i] <= testFrom), te = byE[e].filter(i => C[i] > testFrom); if (!te.length) continue;
  const m = fit(cols, y, tr, LAMBDA, [0]);
  for (const i of te) { let eta = m.b0; for (let j = 0; j < SEL.length; j++) eta += m.beta[j] * (cols[j][i] - m.mu[j]) / m.sd[j]; pNew[i] = 1 / (1 + Math.exp(-eta)); pShip[i] = shipScore(SHIP.models[e], i); }
}
function met(p, f) { let s = 0, b = 0, a = 0, m = 0; for (let i = 0; i < n; i++) { if (!isFinite(p[i]) || !f(i)) continue; s += ll(p[i], y[i]); b += (p[i] - y[i]) ** 2; a += (p[i] >= .5) === (y[i] === 1); m++; } return { ll: +(s / m).toFixed(5), brier: +(b / m).toFixed(5), acc: +(a / m * 100).toFixed(2), n: m }; }
const days = new Map(); for (let i = 0; i < n; i++) if (isFinite(pNew[i])) { const d = Math.floor(C[i] / 86400), a = days.get(d) || [0, 0]; a[0] += ll(pShip[i], y[i]) - ll(pNew[i], y[i]); a[1]++; days.set(d, a); }
const dv = [...days.values()]; let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647; const bs = [];
for (let b = 0; b < 2000; b++) { let s = 0, c = 0; for (let k = 0; k < dv.length; k++) { const x = dv[Math.floor(rnd() * dv.length)]; s += x[0]; c += x[1]; } bs.push(s / c); } bs.sort((a, b) => a - b);
const out = { trainedThrough, last, testFrom, testDays: +((last - testFrom) / 86400).toFixed(2), freshDays: +freshDays.toFixed(2), overlap,
  shipped: met(pShip, () => true), challenger: met(pNew, () => true),
  byE: Object.fromEntries([0, 1, 5, 10, 14].map(e => [e, { shipped: met(pShip, i => E[i] === e), challenger: met(pNew, i => E[i] === e) }])),
  gainNewVsShipped: { mean: dv.reduce((a, x) => a + x[0], 0) / dv.reduce((a, x) => a + x[1], 0), ci95: [bs[50], bs[1949]] } };
fs.writeFileSync(DATA + '/holdout.json', JSON.stringify(out, null, 1)); console.log(JSON.stringify(out));
