// load the app's browser modules into Node
globalThis.window = globalThis; globalThis.KB = {};
const fs = require('fs'), vm = require('vm'), D = require('path').join(__dirname, '..', 'js') + '/';
for (const f of ['util.js', 'model.js', 'forecast.js', 'regime.js', 'predict.js', 'm15model.js']) vm.runInThisContext(fs.readFileSync(D + f, 'utf8'), { filename: f });
const KB = globalThis.KB;
// ridge logistic with intercept on standardized features. X: array of Float64Array columns, y: Uint8Array, idx: row indices
function fit(cols, y, idx, lambda, free) {
  free = free || [];
  const k = cols.length, n = idx.length, mu = new Float64Array(k), sd = new Float64Array(k);
  for (let j = 0; j < k; j++) { let s = 0, s2 = 0; const c = cols[j]; for (const i of idx) { s += c[i]; s2 += c[i] * c[i]; } mu[j] = s / n; sd[j] = Math.sqrt(Math.max(1e-12, s2 / n - mu[j] * mu[j])) || 1; }
  const p = k + 1, b = new Float64Array(p); // b[0] intercept
  const Z = new Float64Array(n * p);
  for (let r = 0; r < n; r++) { const i = idx[r]; Z[r * p] = 1; for (let j = 0; j < k; j++) Z[r * p + j + 1] = (cols[j][i] - mu[j]) / sd[j]; }
  for (let it = 0; it < 30; it++) {
    const g = new Float64Array(p), H = new Float64Array(p * p);
    for (let r = 0; r < n; r++) {
      let eta = 0; const o = r * p; for (let j = 0; j < p; j++) eta += b[j] * Z[o + j];
      const pr = 1 / (1 + Math.exp(-eta)), w = Math.max(1e-6, pr * (1 - pr)), res = y[idx[r]] - pr;
      for (let j = 0; j < p; j++) { const zj = Z[o + j]; g[j] += zj * res; const wz = w * zj; for (let l = j; l < p; l++) H[j * p + l] += wz * Z[o + l]; }
    }
    for (let j = 0; j < p; j++) for (let l = 0; l < j; l++) H[j * p + l] = H[l * p + j];
    for (let j = 1; j < p; j++) { if (free.includes(j - 1)) continue; g[j] -= lambda * b[j]; H[j * p + j] += lambda; }
    const A = []; for (let j = 0; j < p; j++) A.push(Array.from(H.subarray(j * p, j * p + p)));
    const d = KB.U.solve(A, Array.from(g)); if (!d) break;
    let mx = 0; for (let j = 0; j < p; j++) { b[j] += d[j]; mx = Math.max(mx, Math.abs(d[j])); } if (mx < 1e-7) break;
  }
  return { b0: b[0], beta: Array.from(b.subarray(1)), mu: Array.from(mu), sd: Array.from(sd) };
}
function predict(m, cols, i) { let eta = m.b0; for (let j = 0; j < cols.length; j++) eta += m.beta[j] * (cols[j][i] - m.mu[j]) / m.sd[j]; return 1 / (1 + Math.exp(-eta)); }
const ll = (p, y) => { p = Math.min(0.999, Math.max(0.001, p)); return -(y ? Math.log(p) : Math.log(1 - p)); };
module.exports = { KB, fit, predict, ll };
