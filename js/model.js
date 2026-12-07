/* KalshiBTC — probability model, trends, walk-forward backtest, calibration */
(function (KB) {
  const U = KB.U; const M = {};
  const TRENDS = ['mom', 'day', 'comb', 'tod'];
  M.TRENDS = TRENDS;
  M.TREND_NAMES = { mom: 'Recent momentum (30 min)', day: "Today's direction (since midnight ET)", comb: 'Momentum + today combined', tod: 'Time-of-day pattern' };

  // ---------- settlement distribution ----------
  // Settlement X = simple average of the last 60 s of the index.
  // T >= 60 s: the average of a random walk over the final minute has the variance of a walk over (T - 40 s),
  //            so we use an effective horizon of T - 40 s (approximation, stated in the UI).
  // T < 60 s : X = (k*A + T*Ybar)/60 where k = seconds already locked, A = their average, Ybar = average of the rest.
  M.dist = function (o) {
    const F = U.family(o.family, o.nu);
    const T = Math.max(0, o.Tsec);
    let c = 0, m = o.S, teffMin;
    if (T >= 60) teffMin = (T - 40) / 60;
    else { const k = 60 - T; const A = o.lockedAvg || o.S; c = k * A / 60; m = T * o.S / 60; teffMin = (T / 3) / 60; }
    const s = Math.max(1e-9, o.sigmaMin * Math.sqrt(teffMin));
    const pDir = U.clamp(o.pDir == null ? 0.5 : o.pDir, 0.01, 0.99);
    const drift = s * F.inv(pDir) * (o.driftScale == null ? 1 : o.driftScale);
    const d = { c, m, s, drift, F, teffMin, sigmaMin: o.sigmaMin, S: o.S, T };
    d.probAbove = K => { if (K <= c) return 1; if (m <= 0) return 0; const z = (Math.log((K - c) / m) - drift) / s; return 1 - F.cdf(z); };
    d.quantile = q => c + m * Math.exp(drift + s * F.inv(q));
    d.pdf = x => { if (x <= c) return 0; const z = (Math.log((x - c) / m) - drift) / s; return F.pdf(z) / (s * (x - c)); };
    d.sigmaUsd = o.S * s; // approx 1-sd in dollars of the settlement
    d.zOf = K => (Math.log(Math.max(1e-9, K - c) / m) - drift) / s; // standard deviations from the median
    return d;
  };

  // ---------- volatility ----------
  M.realizedSigmaMin = function (c1, windowMin) { // per-minute log vol from 1-minute closes
    const a = c1.slice(-(windowMin + 1)); const r = [];
    for (let i = 1; i < a.length; i++) if (a[i].t - a[i - 1].t === 60) r.push(Math.log(a[i].close / a[i - 1].close));
    return r.length >= 5 ? U.rms(r) : NaN;
  };
  M.clockVol = function (h1) { // per NY clock hour: rms of hourly log return -> per-minute sigma; plus up frequency and mean abs move
    const buckets = Array.from({ length: 24 }, () => ({ r: [], up: 0, n: 0, absUsd: [] }));
    for (const b of h1) { const h = U.nyHour(b.t); const r = Math.log(b.close / b.open); const bk = buckets[h]; bk.r.push(r); bk.n++; if (b.close >= b.open) bk.up++; bk.absUsd.push(Math.abs(b.close - b.open)); }
    return buckets.map((bk, h) => ({ h, n: bk.n, sigmaHour: U.rms(bk.r), sigmaMin: U.rms(bk.r) / Math.sqrt(60), upFreq: bk.n ? bk.up / bk.n : NaN, meanAbsUsd: U.mean(bk.absUsd) }));
  };
  M.blendSigma = (sReal, sClock, w) => {
    if (!isFinite(sReal)) return sClock; if (!isFinite(sClock)) return sReal;
    return Math.sqrt(w * sReal * sReal + (1 - w) * sClock * sClock);
  };

  // ---------- trends ----------
  M.states = function (S, P30, Pmid, clockHour) {
    const mom = S >= P30 ? 'U' : 'D', day = S >= Pmid ? 'U' : 'D';
    return { mom, day, comb: mom === day ? mom : 'M', tod: String(clockHour) };
  };
  M.combine = function (P, W) { // weighted average in log-odds space
    let sw = 0, sx = 0;
    for (const k of TRENDS) { if (P[k] == null) continue; sw += W[k]; sx += W[k] * U.logit(U.clamp(P[k], 0.01, 0.99)); }
    return sw ? U.sigmoid(sx / sw) : 0.5;
  };

  // Walk-forward backtest over 5-minute Coinbase candles (proxy for BRTI).
  // For every past hour H and minute offset m (0..55 step 5): predict P(end-of-hour >= price at H+m) from
  // counts accumulated only from earlier hours, then add the outcome to the counts.
  M.backtest = function (c5, clockVol, opts) {
    opts = opts || {}; const W_SHRINK = 6, WARM = 48;
    const px = new Map(); for (const b of c5) px.set(b.t + 300, b.close); // price at bar end
    const get = t => px.get(t);
    const counts = {}, acc = {}, recent = {};
    for (const k of TRENDS) { counts[k] = {}; acc[k] = {}; recent[k] = {}; }
    const cnt = (k, key) => counts[k][key] || (counts[k][key] = [0, 0]);
    const ac = (k, key) => acc[k][key] || (acc[k][key] = [0, 0]);
    const points = [];
    if (!c5.length) return { points, counts, acc, recent };
    const first = Math.ceil((c5[0].t + 2 * 3600) / 3600) * 3600, last = Math.floor((c5[c5.length - 1].t + 300) / 3600) * 3600 - 3600;
    let hi = 0;
    for (let H = first; H <= last; H += 3600, hi++) {
      const open = get(H), end = get(H + 3600); if (open == null || end == null) continue;
      const ch = U.nyHour(H);
      for (let m = 0; m < 60; m += 5) {
        const t = H + m * 60, S = get(t), P30 = get(t - 1800); const mid = U.nyMidnight(t); const Pmid = t === mid ? S : get(mid);
        if (S == null || P30 == null || Pmid == null) continue;
        const st = M.states(S, P30, Pmid, ch); const up = end >= S;
        const P = {}, Wt = {};
        for (const k of TRENDS) {
          const c = cnt(k, m + '|' + st[k]); P[k] = (c[0] + 1) / (c[1] + 2);
          const aAll = ac(k, String(m)), aH = ac(k, m + '|' + ch);
          const accAll = (aAll[0] + 1) / (aAll[1] + 2); const accH = (aH[0] + W_SHRINK * accAll) / (aH[1] + W_SHRINK);
          Wt[k] = Math.max(0, accH - 0.5) + 0.005;
        }
        const Pc = M.combine(P, Wt);
        // realized sigma at t from trailing 12 five-minute returns
        const rr = []; for (let j = 0; j < 12; j++) { const a = get(t - j * 300), b = get(t - (j + 1) * 300); if (a && b) rr.push(Math.log(a / b)); }
        const sReal = rr.length >= 6 ? U.rms(rr) / Math.sqrt(5) : NaN;
        if (hi >= WARM) points.push({ H, m, t, S, open, end, up, upOpen: end >= open, Pc, P: Object.assign({}, P), sReal, sClock: clockVol[ch].sigmaMin, ch });
        // update with outcome (after predicting)
        for (const k of TRENDS) {
          const c = cnt(k, m + '|' + st[k]); c[1]++; if (up) c[0]++;
          if (P[k] !== 0.5) {
            const hit = (P[k] > 0.5) === up ? 1 : 0;
            for (const key of [String(m), m + '|' + ch]) { const a = ac(k, key); a[1]++; a[0] += hit; }
            (recent[k][m] || (recent[k][m] = [])).push({ H, hit });
          }
        }
      }
    }
    return { points, counts, acc, recent, first, last };
  };

  // Live trend statistics from the final backtest counts
  M.liveTrends = function (bt, m, st, ch, nowTs) {
    const out = {}; const P = {}, Wt = {};
    for (const k of TRENDS) {
      const c = (bt.counts[k] || {})[m + '|' + st[k]] || [0, 0];
      const aAll = (bt.acc[k] || {})[String(m)] || [0, 0], aH = (bt.acc[k] || {})[m + '|' + ch] || [0, 0];
      const accAll = (aAll[0] + 1) / (aAll[1] + 2); const accH = (aH[0] + 6 * accAll) / (aH[1] + 6);
      const rec = ((bt.recent[k] || {})[m] || []).filter(x => x.H >= nowTs - 24 * 3600);
      const recAcc = rec.length ? rec.reduce((s, x) => s + x.hit, 0) / rec.length : NaN;
      P[k] = (c[0] + 1) / (c[1] + 2); Wt[k] = Math.max(0, accH - 0.5) + 0.005;
      out[k] = { state: st[k], P: P[k], ups: c[0], n: c[1], accAll, nAll: aAll[1], accHourRaw: aH[1] ? aH[0] / aH[1] : NaN, accHour: accH, nHour: aH[1], recAcc, nRec: rec.length };
    }
    const sw = TRENDS.reduce((s, k) => s + Wt[k], 0);
    for (const k of TRENDS) out[k].weight = Wt[k] / sw;
    return { trends: out, Pc: M.combine(P, Wt) };
  };

  M.pointProb = function (pt, a, k, volW, family, nu, baselineKey) {
    const sig = k * M.blendSigma(pt.sReal, pt.sClock, volW);
    const pDir = 0.5 + a * (pt.Pc - 0.5);
    const d = M.dist({ S: pt.S, Tsec: (60 - pt.m) * 60, sigmaMin: sig, pDir, family, nu });
    return d.probAbove(baselineKey === 'live' ? pt.S : pt.open);
  };
  // Fit drift-shrink a and vol multiplier k on walk-forward points (task: end >= hour open), by log loss
  M.calibrate = function (points, volW, family, nu) {
    const pts = points.filter(p => isFinite(p.sClock));
    const ll = (a, k) => { let s = 0; for (const p of pts) { const q = U.clamp(M.pointProb(p, a, k, volW, family, nu, 'open'), 1e-4, 1 - 1e-4); s -= p.upOpen ? Math.log(q) : Math.log(1 - q); } return s / pts.length; };
    let best = { a: 1, k: 1, ll: Infinity };
    if (pts.length < 50) return { a: 1, k: 1, ll: NaN, raw: NaN, n: pts.length, ok: false };
    for (let a = 0; a <= 2.0001; a += 0.25) for (let k = 0.6; k <= 1.80001; k += 0.1) { const v = ll(a, k); if (v < best.ll) best = { a, k: +k.toFixed(2), ll: v }; }
    const raw = ll(1, 1);
    // reliability bins (10) at the fitted parameters, and directional accuracy
    const bins = Array.from({ length: 10 }, () => ({ n: 0, sp: 0, so: 0 }));
    let brier = 0, hits = 0;
    for (const p of pts) { const q = M.pointProb(p, best.a, best.k, volW, family, nu, 'open'); const b = bins[Math.min(9, Math.floor(q * 10))]; b.n++; b.sp += q; b.so += p.upOpen ? 1 : 0; brier += (q - (p.upOpen ? 1 : 0)) ** 2; if ((q >= 0.5) === p.upOpen) hits++; }
    return { a: best.a, k: best.k, ll: best.ll, raw, n: pts.length, ok: true, brier: brier / pts.length, acc: hits / pts.length, bins: bins.map((b, i) => ({ lo: i / 10, n: b.n, pred: b.n ? b.sp / b.n : NaN, obs: b.n ? b.so / b.n : NaN })) };
  };

  // ---------- Kalshi market helpers ----------
  M.marketCurve = function (markets) { // monotone (non-increasing) market P(>= level)
    const pts = markets.map(m => ({ level: m.level, p: KB.D.marketProb(m) })).filter(x => x.p != null).sort((a, b) => a.level - b.level);
    for (let i = 1; i < pts.length; i++) pts[i].p = Math.min(pts[i].p, pts[i - 1].p);
    return pts;
  };
  M.interp = function (curve, K) {
    if (!curve || curve.length < 2) return null;
    if (K < curve[0].level || K > curve[curve.length - 1].level) return null;
    for (let i = 1; i < curve.length; i++) if (K <= curve[i].level) { const a = curve[i - 1], b = curve[i]; const w = (K - a.level) / (b.level - a.level || 1); return a.p + w * (b.p - a.p); }
    return null;
  };
  M.impliedMedian = function (curve) {
    for (let i = 1; i < curve.length; i++) if (curve[i - 1].p >= 0.5 && curve[i].p < 0.5) { const a = curve[i - 1], b = curve[i]; return a.level + (a.p - 0.5) / (a.p - b.p) * (b.level - a.level); }
    return null;
  };
  // Blend model with Kalshi. Lean away from the market only when the trend signal disagrees with the market's lean.
  M.blendInfo = function (pDir, pMktAtSpot, cfg) {
    const trendLean = Math.abs(pDir - 0.5) >= 0.03 ? Math.sign(pDir - 0.5) : 0;
    const mktLean = pMktAtSpot == null ? 0 : (Math.abs(pMktAtSpot - 0.5) >= 0.02 ? Math.sign(pMktAtSpot - 0.5) : 0);
    const disagree = trendLean !== 0 && mktLean !== 0 && trendLean !== mktLean;
    return { disagree, trendLean, mktLean, wMkt: disagree ? cfg.wMktDisagree : cfg.wMktAgree };
  };
  M.blend = (pModel, pMkt, wMkt) => pMkt == null ? pModel : wMkt * pMkt + (1 - wMkt) * pModel;

  // Best side across markets; edges are after the verified Kalshi taker fee.
  M.bestSide = function (rows, cfg) {
    let best = null;
    for (const r of rows) {
      if (!r.mkt || r.pWin == null) continue;
      const m = r.mkt;
      if (m.yesAsk > 0 && m.yesAsk < 1) { const fee = U.takerFeePerContract(m.yesAsk, cfg.contracts, 1); const e = r.pWin - m.yesAsk - fee; if (!best || e > best.edge) best = { side: 'YES', level: r.level, label: m.label, price: m.yesAsk, fee, pWin: r.pWin, edge: e, edgeGross: r.pWin - m.yesAsk, ticker: m.ticker }; }
      if (m.noAsk > 0 && m.noAsk < 1) { const fee = U.takerFeePerContract(m.noAsk, cfg.contracts, 1); const e = (1 - r.pWin) - m.noAsk - fee; if (!best || e > best.edge) best = { side: 'NO', level: r.level, label: m.label, price: m.noAsk, fee, pWin: 1 - r.pWin, edge: e, edgeGross: (1 - r.pWin) - m.noAsk, ticker: m.ticker }; }
    }
    return best;
  };
  KB.M = M;
})(window.KB);
