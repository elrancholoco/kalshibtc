// Build the per-(block, elapsed minute) feature table from 1-minute Coinbase candles -> rows.bin (JSON meta + columns)
const fs = require('fs'); const { KB } = require('./lib'); const MM = KB.MM, R = KB.R, U = KB.U;
const raw = JSON.parse(fs.readFileSync('m1.json')); const ts = Object.keys(raw).map(Number).sort((a, b) => a - b);
const t0 = ts[0] + 60, N = (ts[ts.length - 1] + 60 - t0) / 60 + 1;
const cl = new Float64Array(N), o4 = new Float64Array(N).fill(NaN), have = new Uint8Array(N), op = new Float64Array(N), vv = new Float64Array(N);
for (const t of ts) { const r = raw[t], k = (t + 60 - t0) / 60; cl[k] = r[3]; op[k] = r[0]; vv[k] = r[4] || 0; o4[k] = (r[0] + r[1] + r[2] + r[3]) / 4; have[k] = 1; }
let last = NaN; for (let k = 0; k < N; k++) { if (have[k]) last = cl[k]; else { cl[k] = last; op[k] = last; } }
const idxOf = t => (t - t0) / 60;
const endAt = m => { const k = idxOf(m); return k >= 0 && k < N && have[k] ? o4[k] : null; };
console.log('bars', ts.length, 'dense', N, 'missing', N - ts.length);
// 15-min endings array for market types
const m0 = Math.ceil(t0 / 900) * 900, mN = Math.floor((t0 + (N - 1) * 60) / 900) * 900, px = [];
for (let m = m0; m <= mN; m += 900) px.push(endAt(m));
const { lab } = R.labels(px); const typeAt = m => lab[(m - m0) / 900];
// per-mark ET info (cached)
const info = new Map(); const nyInfo = m => { let v = info.get(m); if (!v) { const q = U.nyParts(m); const day = Math.round(Date.UTC(q.y, q.mo - 1, q.d) / 86400000); v = { slot: q.h * 4 + Math.floor(q.mi / 15), day, wd: new Date(day * 86400000).getUTCDay() }; info.set(m, v); } return v; };
// block outcomes in time order + per-slot histories
const blocks = []; const slotHist = Array.from({ length: 96 }, () => []);
for (let C = m0 + 900; C <= mN; C += 900) { const a = endAt(C - 900), b = endAt(C); if (a == null || b == null) continue; const I = nyInfo(C); const ret = b / a - 1; blocks.push({ C, a, b, up: b >= a ? 1 : 0, ret, ...I }); }
const retAt = new Map(blocks.map(b => [b.C, b.ret]));
const cols = Object.fromEntries(MM.ALL.map(id => [id, []])); const meta = { C: [], e: [], up: [], type: [], slot: [], sig: [] };
let nb = 0;
for (const B of blocks) {
  const C = B.C;
  // slot history before this block's day
  const H = slotHist[B.slot]; const tod = {};
  for (const Nd of [7, 30, 90, 180]) { let up = 0, n = 0; for (let i = H.length - 1; i >= 0 && H[i].day >= B.day - Nd; i--) { if (H[i].day >= B.day) continue; up += H[i].up; n++; } tod['t' + Nd] = [up, n]; }
  let wu = 0, wn = 0; for (let i = H.length - 1; i >= 0 && H[i].day >= B.day - 364; i--) if (H[i].day < B.day && H[i].wd === B.wd) { wu += H[i].up; wn++; }
  const prev = [retAt.get(C - 900), retAt.get(C - 1800)];
  let streak = 0, dir = 0; for (let j = 1; j <= 12; j++) { const r = retAt.get(C - 900 * j); if (r == null) break; const d = r >= 0 ? 1 : -1; if (!dir) dir = d; if (d !== dir) break; streak += d; }
  const ctx = { prev, streak, tod, wd: [wu, wn], type: typeAt(C - 900) };
  for (let e = 0; e <= 14; e++) {
    const tf = C - 900 + 60 * e, k = idxOf(tf); if (k < 1500 || !have[k]) continue;
    const f = MM.features(cl, k, cl[k], B.a, C - tf, ctx, { op, v: vv }); if (!f) continue;
    for (const id of MM.ALL) cols[id].push(f[id]);
    meta.C.push(C); meta.e.push(e); meta.up.push(B.up); meta.type.push(ctx.type || 'na'); meta.slot.push(B.slot); meta.sig.push(f._sig);
  }
  H.push({ day: B.day, wd: B.wd, up: B.up }); nb++;
}
console.log('blocks', nb, 'rows', meta.C.length, 'from', new Date(blocks[0].C * 1000).toISOString(), 'to', new Date(blocks[blocks.length - 1].C * 1000).toISOString());
fs.writeFileSync('rows.json', JSON.stringify({ cols, meta }));
