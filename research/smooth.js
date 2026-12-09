// Rating flicker diagnosis + smoothing variants for the -4..+4 rating.
// Inputs: rows.json meta, OOS probabilities (default oos_sel_3000.json key 'sel', or env PFILE/PKEY), kalshi.json 1-min quotes.
// For every contract, minutes e = 1..14 with a valid quote (spread <= 10c). Rating at minute e uses the quote at that minute's close.
const fs = require('fs'); const { KB, ll } = require('./lib'); const U = KB.U;
const { meta } = JSON.parse(fs.readFileSync('rows.json')); const PO = JSON.parse(fs.readFileSync(process.env.PFILE || 'oos_sel_3000.json')).P; const pk = PO[process.env.PKEY || 'sel'];
const K = JSON.parse(fs.readFileSync('kalshi.json'));
const n = meta.C.length; const idx = new Map(); for (let i = 0; i < n; i++) if (pk[i] != null) idx.set(meta.C[i] + ':' + meta.e[i], i);
const fee = p => U.takerFeePerContract(p, 100, 1); const TH = [0.02, 0.05, 0.10];
const mag = ed => ed <= 0 ? 0 : ed <= TH[0] ? 1 : ed <= TH[1] ? 2 : ed <= TH[2] ? 3 : 4;
const edges = (p, bid, ask) => { const eY = p - ask - fee(ask), na = 1 - bid, eN = (1 - p) - na - fee(na); return { eY, eN }; };
const lvlOf = (eY, eN) => { const s = eY >= eN ? 1 : -1, m = mag(Math.max(eY, eN)); return m ? s * m : 0; };
// contracts: sequence of minutes
const CT = [];
for (const [tk, m] of Object.entries(K)) { if (!m.c || !m.result) continue; const yk = m.result === 'yes' ? 1 : 0; const qm = new Map(m.c.map(c => [c[0], c]));
  const p0i = idx.get(m.close + ':0'); const seq = [];
  for (let e = 1; e <= 14; e++) { const i = idx.get(m.close + ':' + e); const q = qm.get(m.close - 900 + 60 * e); if (i == null || !q) { seq.push(null); continue; } const [, bid, ask] = q; if (!(bid > 0 && ask > 0 && ask < 1 && ask - bid <= 0.1)) { seq.push(null); continue; } seq.push({ e, p: pk[i], bid, ask }); }
  if (seq.filter(Boolean).length >= 8) CT.push({ tk, yk, p0: p0i != null ? pk[p0i] : null, seq }); }
console.log('contracts', CT.length);
// ---- variants: function(contract) -> array of levels (null where no quote)
function run(ct, V) { const out = []; let st = null;
  for (const s of ct.seq) { if (!s) { out.push(null); continue; } const { eY, eN } = edges(s.p, s.bid, s.ask);
    let L;
    if (V.type === 'raw') L = lvlOf(eY, eN);
    else if (V.type === 'emaP') { st = st == null ? (ct.p0 != null ? V.a * s.p + (1 - V.a) * ct.p0 : s.p) : V.a * s.p + (1 - V.a) * st; const g = edges(st, s.bid, s.ask); L = lvlOf(g.eY, g.eN); }
    else if (V.type === 'emaE') { st = st ? { y: V.a * eY + (1 - V.a) * st.y, n: V.a * eN + (1 - V.a) * st.n } : { y: eY, n: eN }; L = lvlOf(st.y, st.n); }
    else if (V.type === 'emaEm') { // EMA of signed net edge vs mid (p - mid), then level from smoothed signed edge minus half-spread & fee
      const mid = (s.bid + s.ask) / 2, d = s.p - mid; st = st == null ? d : V.a * d + (1 - V.a) * st; const pS = mid + st; const g = edges(pS, s.bid, s.ask); L = lvlOf(g.eY, g.eN); }
    else if (V.type === 'hyst') { const raw = lvlOf(eY, eN); if (st == null) st = raw; else if (raw !== st) { // move only if the raw edge clears the boundary by margin h
        const side = Math.sign(st), cur = side > 0 ? eY : side < 0 ? eN : Math.max(eY, eN); const lo = Math.abs(st) === 0 ? -9 : [0, 0, TH[0], TH[1], TH[2]][Math.abs(st)], hi = [0, TH[0], TH[1], TH[2], 9][Math.abs(st)];
        const rs = Math.sign(raw), re = rs > 0 ? eY : rs < 0 ? eN : Math.max(eY, eN);
        if (st === 0) { if (re > V.h) st = raw; } else if (cur < lo - V.h || cur > hi + V.h || (rs && rs !== side && re > V.h)) st = raw; }
      L = st; }
    else if (V.type === 'hold') { const raw = lvlOf(eY, eN); if (st == null) st = { L: raw, t: 0 }; else { st.t++; if (raw !== st.L && st.t >= V.N) st = { L: raw, t: 0 }; } L = st.L; }
    else if (V.type === 'emaEh') { // EMA of edges + hysteresis margin on the smoothed edges
      st = st ? { y: V.a * eY + (1 - V.a) * st.y, n: V.a * eN + (1 - V.a) * st.n, L: st.L } : { y: eY, n: eN, L: null }; const raw = lvlOf(st.y, st.n);
      if (st.L == null || raw === st.L) st.L = raw; else { const side = Math.sign(st.L), a = Math.abs(st.L), cur = side > 0 ? st.y : side < 0 ? st.n : Math.max(st.y, st.n); const lo = a === 0 ? -9 : [0, 0, TH[0], TH[1], TH[2]][a], hi = [0, TH[0], TH[1], TH[2], 9][a]; const rs = Math.sign(raw), re = rs > 0 ? st.y : rs < 0 ? st.n : Math.max(st.y, st.n);
        if (a === 0) { if (re > V.h) st.L = raw; } else if (cur < lo - V.h || cur > hi + V.h || (rs && rs !== side && re > V.h)) st.L = raw; }
      L = st.L; }
    out.push(L); }
  return out; }
function rng(seed) { return () => (seed = (seed * 16807) % 2147483647) / 2147483647; }
function boot(v) { const r = rng(5), bs = []; for (let b = 0; b < 1000; b++) { let s = 0, c = 0; for (let k = 0; k < v.length; k++) { const x = v[Math.floor(r() * v.length)]; s += x[0]; c += x[1]; } bs.push(c ? s / c : 0); } bs.sort((a, b) => a - b); return [bs[25], bs[974]]; }
function evalV(V) { const per = {}; for (let L = -4; L <= 4; L++) per[L] = { pm: new Map(), n: 0, w: 0, pnl: 0 };
  let chg = 0, flip = 0, tr = 0, flipC = 0, first = [], anyBet = [], strong = 0;
  for (const ct of CT) { const Ls = run(ct, V); let prev = null, lastNZ = 0, fl = 0;
    for (let j = 0; j < ct.seq.length; j++) { const s = ct.seq[j], L = Ls[j]; if (L == null) continue;
      if (prev != null) { tr++; if (L !== prev) chg++; }
      if (L !== 0) { if (lastNZ && Math.sign(L) !== Math.sign(lastNZ)) { flip++; fl = 1; } lastNZ = L; }
      prev = L;
      const side = L > 0 ? 1 : L < 0 ? -1 : 0; const { eY, eN } = edges(s.p, s.bid, s.ask); const sd = side || (eY >= eN ? 1 : -1);
      const price = sd > 0 ? s.ask : 1 - s.bid, cost = price + fee(price), win = sd > 0 ? ct.yk : 1 - ct.yk, pnl = win - cost;
      const P = per[L]; P.n++; P.w += win; P.pnl += pnl; const a = P.pm.get(ct.tk) || [0, 0]; a[0] += pnl; a[1]++; P.pm.set(ct.tk, a); }
    flipC += fl;
    for (let j = 0; j < ct.seq.length; j++) { const L = Ls[j]; if (L != null && Math.abs(L) >= 3) { const s = ct.seq[j]; const sd = Math.sign(L), price = sd > 0 ? s.ask : 1 - s.bid; first.push([(sd > 0 ? ct.yk : 1 - ct.yk) - price - fee(price), 1, L]); break; } } }
  const lev = {}; for (let L = -4; L <= 4; L++) { const P = per[L]; lev[L] = { n: P.n, markets: P.pm.size, win: P.n ? +(P.w / P.n * 100).toFixed(1) : null, pnl: P.n ? +(P.pnl / P.n * 100).toFixed(2) : null, ci: P.n ? boot([...P.pm.values()]).map(x => +(x * 100).toFixed(2)) : null }; }
  const fb = { n: first.length, win: +(first.filter(x => x[0] > 0).length / first.length * 100).toFixed(1), pnl: +(first.reduce((a, x) => a + x[0], 0) / first.length * 100).toFixed(2), ci: boot(first).map(x => +(x * 100).toFixed(2)) };
  // strong-side aggregate: all minutes with |L|>=3 pooled
  const sp = []; for (const L of [-4, -3, 3, 4]) for (const v of per[L].pm.values()) sp.push(v); const strongAgg = { n: [-4, -3, 3, 4].reduce((a, L) => a + per[L].n, 0), pnl: +([-4, -3, 3, 4].reduce((a, L) => a + per[L].pnl, 0) / Math.max(1, [-4, -3, 3, 4].reduce((a, L) => a + per[L].n, 0)) * 100).toFixed(2), ci: boot(sp).map(x => +(x * 100).toFixed(2)) };
  // all nonzero pooled
  const nz = []; let nzn = 0, nzp = 0; for (let L = -4; L <= 4; L++) if (L) { nzn += per[L].n; nzp += per[L].pnl; for (const v of per[L].pm.values()) nz.push(v); }
  return { V, changesPerContract: +(chg / CT.length).toFixed(2), changeRate: +(chg / tr).toFixed(3), signFlipsPerContract: +(flip / CT.length).toFixed(2), contractsWithFlip: +(flipC / CT.length * 100).toFixed(1), levels: lev, firstBet3: fb, strong: strongAgg, nonzero: { n: nzn, pnl: +(nzp / nzn * 100).toFixed(2), ci: boot(nz).map(x => +(x * 100).toFixed(2)) } }; }
// ---- diagnosis: decomposition of minute-to-minute changes
function diag() { let tr = 0, chg = 0, chgP = 0, chgQ = 0; let vp = 0, vq = 0, cv = 0, m = 0;
  for (const ct of CT) { let pr = null; for (const s of ct.seq) { if (!s) { pr = null; continue; } if (pr) { tr++; const a = edges(pr.p, pr.bid, pr.ask), b = edges(s.p, s.bid, s.ask); const L0 = lvlOf(a.eY, a.eN), L1 = lvlOf(b.eY, b.eN); if (L0 !== L1) chg++;
        const onlyP = edges(s.p, pr.bid, pr.ask), onlyQ = edges(pr.p, s.bid, s.ask); if (lvlOf(onlyP.eY, onlyP.eN) !== L0) chgP++; if (lvlOf(onlyQ.eY, onlyQ.eN) !== L0) chgQ++;
        const dp = s.p - pr.p, dq = (s.bid + s.ask) / 2 - (pr.bid + pr.ask) / 2; vp += dp * dp; vq += dq * dq; cv += dp * dq; m++; } pr = s; } }
  return { transitions: tr, changeRate: chg / tr, ifOnlyModelMoved: chgP / tr, ifOnlyQuoteMoved: chgQ / tr, sdModelPerMin: Math.sqrt(vp / m), sdMidPerMin: Math.sqrt(vq / m), corr: cv / Math.sqrt(vp * vq), sdNetEdgePerMin: Math.sqrt((vp + vq - 2 * cv) / m) }; }
const D = diag(); console.log('diag', JSON.stringify(D));
const VARS = [{ type: 'raw' }];
for (const a of [0.5, 0.3, 0.2]) VARS.push({ type: 'emaP', a }); for (const a of [0.5, 0.3, 0.2]) VARS.push({ type: 'emaE', a }); for (const a of [0.5, 0.3, 0.2]) VARS.push({ type: 'emaEm', a });
for (const h of [0.01, 0.02, 0.03]) VARS.push({ type: 'hyst', h }); for (const N of [2, 3, 5]) VARS.push({ type: 'hold', N });
for (const a of [0.5, 0.3]) for (const h of [0.01, 0.02]) VARS.push({ type: 'emaEh', a, h });
const R = VARS.map(evalV);
for (const r of R) console.log(JSON.stringify(r.V).padEnd(30), 'chg/ct', r.changesPerContract, 'flips/ct', r.signFlipsPerContract, '%ctFlip', r.contractsWithFlip, '| strong', r.strong.n, r.strong.pnl, r.strong.ci.join('..'), '| first3', r.firstBet3.n, r.firstBet3.pnl, r.firstBet3.ci.join('..'), '| nz', r.nonzero.pnl, '| -4', r.levels[-4].pnl, '-3', r.levels[-3].pnl, '+3', r.levels[3].pnl, '+4', r.levels[4].pnl);
fs.writeFileSync(process.env.OUT || 'smooth.json', JSON.stringify({ diag: D, contracts: CT.length, variants: R }, null, 1));
