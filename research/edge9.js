// 9-level rating (-4..+4): sign = side (+UP, -DOWN), magnitude from the fee-adjusted edge of the model's side vs the Kalshi ask.
// Thresholds: (0,2], (2,5], (5,10], >10 pts. 0 = no positive edge on either side.
// SHIPPED rating is SMOOTHED: EMA (alpha 0.3 per minute) of the YES-edge and NO-edge within the contract, level from the smoothed edges
// (chosen in research/smooth.js, 2026-12-09). Bets are still priced at the CURRENT ask. The raw (instantaneous) table is kept for comparison.
// Probabilities: out-of-sample walk-forward (oos_sel_3000.json). Quotes: settled Kalshi KXBTC15M 1-min candles in kalshi.json.
const fs = require('fs'); const { KB } = require('./lib'); const U = KB.U;
const SMOOTH = { type: 'emaE', a: 0.3 };
const { meta } = JSON.parse(fs.readFileSync('rows.json')); const o = JSON.parse(fs.readFileSync(process.argv[2] || 'oos_sel_3000.json')).P; const K = JSON.parse(fs.readFileSync('kalshi.json'));
const n = meta.C.length, C = meta.C, E = meta.e; const idx = new Map(); for (let i = 0; i < n; i++) if (o.sel[i] != null) idx.set(C[i] + ':' + E[i], i);
const fee = p => U.takerFeePerContract(p, 100, 1);
const TH = [0.02, 0.05, 0.10];
const mag = edge => edge <= 0 ? 0 : edge <= TH[0] ? 1 : edge <= TH[1] ? 2 : edge <= TH[2] ? 3 : 4;
const lvl = (eY, eN) => { const s = eY >= eN ? 1 : -1, m = mag(Math.max(eY, eN)); return m ? s * m : 0; };
const rowsS = [], rowsR = []; const stab = { raw: [0, 0, 0], smooth: [0, 0, 0] }; let nct = 0;
for (const [tk, m] of Object.entries(K)) { if (!m.c || !m.result) continue; const yk = m.result === 'yes' ? 1 : 0; const qm = new Map(m.c.map(c => [c[0], c]));
  let sy = null, sn = null, prevR = null, prevS = null, nzR = 0, nzS = 0, flR = 0, flS = 0, any = 0;
  for (let e = 1; e <= 14; e++) { const i = idx.get(m.close + ':' + e); if (i == null) continue; const q = qm.get(m.close - 900 + 60 * e); if (!q) continue; const [, bid, ask] = q; if (!(bid > 0 && ask > 0 && ask < 1 && ask - bid <= 0.1)) continue;
    const p = o.sel[i], eY = p - ask - fee(ask), noAsk = 1 - bid, eN = (1 - p) - noAsk - fee(noAsk);
    sy = sy == null ? eY : SMOOTH.a * eY + (1 - SMOOTH.a) * sy; sn = sn == null ? eN : SMOOTH.a * eN + (1 - SMOOTH.a) * sn;
    const LR = lvl(eY, eN), LS = lvl(sy, sn); any = 1;
    for (const [L, rows, k] of [[LR, rowsR, 'raw'], [LS, rowsS, 'smooth']]) {
      const side = L > 0 ? 1 : L < 0 ? -1 : (eY >= eN ? 1 : -1), price = side > 0 ? ask : noAsk, cost = price + fee(price), win = side > 0 ? yk : 1 - yk;
      rows.push({ tk, e, level: L, pnl: win - cost, cost, win, price }); }
    if (prevR != null) { stab.raw[0]++; stab.smooth[0]++; if (LR !== prevR) stab.raw[1]++; if (LS !== prevS) stab.smooth[1]++; }
    if (LR) { if (nzR && Math.sign(LR) !== Math.sign(nzR)) { stab.raw[2]++; flR = 1; } nzR = LR; } if (LS) { if (nzS && Math.sign(LS) !== Math.sign(nzS)) { stab.smooth[2]++; flS = 1; } nzS = LS; }
    prevR = LR; prevS = LS; }
  if (any) { nct++; stab.raw.push(flR); stab.smooth.push(flS); } }
function stats(sub) { const mk = new Map(); for (const r of sub) { const a = mk.get(r.tk) || [0, 0]; a[0] += r.pnl; a[1]++; mk.set(r.tk, a); } const v = [...mk.values()]; let seed = 3; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647; const bs = []; for (let b = 0; b < 2000; b++) { let s = 0, c = 0; for (let k = 0; k < v.length; k++) { const x = v[Math.floor(rnd() * v.length)]; s += x[0]; c += x[1]; } bs.push(c ? s / c : 0); } bs.sort((a, b) => a - b);
  const pnl = sub.reduce((a, r) => a + r.pnl, 0), cost = sub.reduce((a, r) => a + r.cost, 0); return { n: sub.length, markets: v.length, win: sub.length ? +(sub.reduce((a, r) => a + r.win, 0) / sub.length * 100).toFixed(1) : null, avgPrice: sub.length ? +(sub.reduce((a, r) => a + r.price, 0) / sub.length).toFixed(3) : null, pnlPerBet: sub.length ? +(pnl / sub.length).toFixed(4) : null, roi: cost ? +(pnl / cost * 100).toFixed(2) : null, ci95: sub.length ? [+(bs[50]).toFixed(4), +(bs[1949]).toFixed(4)] : null }; }
const band = m => m === 0 ? [-9, 0] : m === 1 ? [0, 0.02] : m === 2 ? [0.02, 0.05] : m === 3 ? [0.05, 0.10] : [0.10, 9];
function table(rows) { const levels = []; for (const lv of [-4, -3, -2, -1, 0, 1, 2, 3, 4]) { const b = band(Math.abs(lv)); levels.push({ level: lv, lo: b[0], hi: b[1], ...stats(rows.filter(r => r.level === lv)) }); }
  const first = new Map(); for (const r of rows.slice().sort((a, b) => a.e - b.e)) if (Math.abs(r.level) >= 3 && !first.has(r.tk)) first.set(r.tk, r);
  const byLevel = {}; for (const lv of [-4, -3, 3, 4]) byLevel[lv] = stats([...first.values()].filter(r => r.level === lv));
  return { levels, firstBetMag3: { all: stats([...first.values()]), byLevel }, strong: stats(rows.filter(r => Math.abs(r.level) >= 3)) }; }
const S = table(rowsS), R = table(rowsR);
const st = k => ({ changesPerContract: +(stab[k][1] / nct).toFixed(2), changeRate: +(stab[k][1] / stab[k][0]).toFixed(3), signFlipsPerContract: +(stab[k][2] / nct).toFixed(2), pctContractsFlipping: +(stab[k].slice(3).reduce((a, b) => a + b, 0) / nct * 100).toFixed(1) });
const days = [...new Set(Object.values(K).map(m => Math.floor((m.close - 1) / 86400)))];
const out = { thresholds: TH, smoothing: SMOOTH, levels: S.levels, firstBetMag3: S.firstBetMag3, strong: S.strong, raw: { levels: R.levels, firstBetMag3: R.firstBetMag3, strong: R.strong }, stability: { raw: st('raw'), smooth: st('smooth'), contracts: nct },
  days: days.length, from: Math.min(...Object.values(K).map(m => m.close)), to: Math.max(...Object.values(K).map(m => m.close)), rows: rowsS.length };
fs.writeFileSync('edge9.json', JSON.stringify(out, null, 1));
for (const [nm, T] of [['SMOOTHED', S], ['RAW', R]]) { console.log(nm); for (const L of T.levels) console.log(String(L.level).padStart(3), 'n', String(L.n).padStart(6), 'win', L.win, 'price', L.avgPrice, 'pnl', L.pnlPerBet, 'ci', L.ci95 && L.ci95.join('..')); console.log('first bet |lvl|>=3', JSON.stringify(T.firstBetMag3.all), 'strong', JSON.stringify(T.strong)); }
console.log('stability', JSON.stringify(out.stability));
