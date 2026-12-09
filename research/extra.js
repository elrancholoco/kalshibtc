// Candidate extra features aligned row-for-row with rows.json: longer-term trend (2h..24h, EMA 4h/24h slopes) and Coinbase volume.
// Output extra.json {cols:{id:[...]}}. Same bar indexing as build.js (index k = bar ending at tf).
const fs = require('fs'); const { KB } = require('./lib'); const MM = KB.MM;
const raw = JSON.parse(fs.readFileSync('m1.json')); const ts = Object.keys(raw).map(Number).sort((a, b) => a - b);
const t0 = ts[0] + 60, N = (ts[ts.length - 1] + 60 - t0) / 60 + 1;
const cl = new Float64Array(N), op = new Float64Array(N), v = new Float64Array(N), have = new Uint8Array(N);
for (const t of ts) { const r = raw[t], k = (t + 60 - t0) / 60; cl[k] = r[3]; op[k] = r[0]; v[k] = r[4] || 0; have[k] = 1; }
let last = NaN; for (let k = 0; k < N; k++) { if (have[k]) last = cl[k]; else { cl[k] = last; op[k] = last; } }
const { meta } = JSON.parse(fs.readFileSync('rows.json')); const n = meta.C.length;
const X = KB.MX; const ids = X.IDS; const cols = Object.fromEntries(ids.map(id => [id, new Array(n)]));
const cv = new Float64Array(N + 1); for (let k = 0; k < N; k++) cv[k + 1] = cv[k] + v[k];
for (let i = 0; i < n; i++) { const tf = meta.C[i] - 900 + 60 * meta.e[i], k = (tf - t0) / 60;
  const f = X.features({ cl, op, v }, k, cl[k], meta.C[i] - tf, meta.sig[i]); for (const id of ids) cols[id][i] = f ? +f[id].toFixed(5) : 0; }
fs.writeFileSync('extra.json', JSON.stringify({ cols })); console.log('rows', n, 'ids', ids.join(','));
