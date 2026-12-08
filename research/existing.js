// Existing ensemble (predict.js, ridge on 5 features, 96 h training, refit every 6 h) replayed over the last DAYS days, per (C, lead)
const fs = require('fs'); const { KB } = require('./lib'); const P = KB.P, U = KB.U;
const DAYS = +process.argv[2] || 30;
const raw = JSON.parse(fs.readFileSync('m1.json')); const ts = Object.keys(raw).map(Number).sort((a, b) => a - b);
const xs = ts.map(t => t + 60), ys = ts.map(t => raw[t][3]); const bm = new Map(ts.map(t => [t, raw[t]]));
const endAt = C => { const r = bm.get(C - 60); return r ? (r[0] + r[1] + r[2] + r[3]) / 4 : null; };
const px = new Map(); for (let m = Math.ceil(xs[0] / 900) * 900; m <= xs[xs.length - 1]; m += 900) { const v = endAt(m); if (v != null) px.set(m, v); }
const data = { xs, ys, endAt, tod: P.buildTodHist(px) };
const lastC = Math.floor(xs[xs.length - 1] / 900) * 900, nB = DAYS * 96, out = {};
let model = null, modelAt = -1e18; const t0 = Date.now();
for (let b = nB - 1; b >= 0; b--) for (const L of [14, 10, 5]) {
  const C = lastC - b * 900, tf = C - L * 60;
  if (tf - modelAt >= 6 * 3600 || !model) { const lt = Math.floor((tf - 1800) / 900) * 900, rows = []; for (let j = 0; j < 384; j++) for (const L2 of [5, 10, 14]) { const s = P.sample(data, lt - j * 900, L2, {}); if (s) rows.push(s); } const m = P.trainModel(rows); if (m) { model = m; modelAt = tf; } }
  const s = P.sample(data, C, L, {}); if (!s || !model) continue; const pr = P.predictSample(model, s);
  out[C + ':' + (15 - L)] = [+pr.ens.toFixed(5), +pr.spot.toFixed(5), s.up];
}
fs.writeFileSync('existing.json', JSON.stringify(out)); console.log('done', Object.keys(out).length, ((Date.now() - t0) / 1000).toFixed(0) + 's');
