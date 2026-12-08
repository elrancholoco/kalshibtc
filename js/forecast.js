/* KalshiBTC — forecast methods, probability bands, and walk-forward backtest for the Endings tab.
   Pure functions (no DOM) so the same code runs live and in the backtest. A forecast made at time tf may only use
   points with time <= tf: callers pass history slices that end at tf (see F.Backtest, which enforces this). */
(function (KB) {
  const U = KB.U, M = KB.M; const F = {};
  F.METHODS = [
    { id: 'spot', name: 'Spot (no change)' },
    { id: 'trend', name: 'Price + small trend' },
    { id: 'p3', name: '3rd-order poly', deg: 3 }, { id: 'p4', name: '4th-order poly', deg: 4 },
    { id: 'p5', name: '5th-order poly', deg: 5 }, { id: 'p6', name: '6th-order poly', deg: 6 }
  ];
  F.methodName = id => (F.METHODS.find(m => m.id === id) || {}).name || id;
  F.DEF = { look: { m15: 45, h1: 180 }, damp: 0.4, hist: { m15: 6, h1: 24 }, volWin: { m15: 60, h1: 180 }, volScale: 1,
    leads: { m15: [5, 10, 14], h1: [15, 30, 55] }, strikeInc: { m15: 50, h1: 100 } };

  // per-minute log volatility from consecutive 1-minute closes (points exactly 60 s apart) over the last winMin minutes
  F.sigmaMin = function (xs, ys, winMin) {
    const n = xs.length; if (n < 3) return NaN;
    const x0 = xs[n - 1] - winMin * 60; let ss = 0, k = 0;
    for (let i = n - 1; i > 0 && xs[i - 1] >= x0 - 1; i--) {
      if (Math.abs(xs[i] - xs[i - 1] - 60) > 1e-6) continue;
      const r = Math.log(ys[i] / ys[i - 1]); ss += r * r; k++;
    }
    return k >= 10 ? Math.sqrt(ss / k) : NaN;
  };
  // exponentially weighted least-squares slope ($/second) over the last lookMin minutes; half-life = lookMin/2
  F.trendSlope = function (xs, ys, tf, lookMin) {
    const x0 = tf - lookMin * 60, hl = lookMin * 30; let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0, k = 0;
    for (let i = xs.length - 1; i >= 0 && xs[i] >= x0; i--) {
      const w = Math.pow(0.5, (tf - xs[i]) / hl), x = xs[i] - tf;
      sw += w; sx += w * x; sy += w * ys[i]; sxx += w * x * x; sxy += w * x * ys[i]; k++;
    }
    if (k < 5) return 0;
    const den = sw * sxx - sx * sx; return den > 1e-9 ? (sw * sxy - sx * sy) / den : 0;
  };
  // forecast of the price level at `close`, made at tf from history (xs, ys: close times and closes, all <= tf)
  // ctx: {xs, ys, tf, close, spot, look, damp, hist (hours), sigmaMin}
  F.center = function (id, c) {
    const spot = c.spot;
    if (id === 'spot') return spot;
    if (id === 'trend') {
      const slope = F.trendSlope(c.xs, c.ys, c.tf, c.look);
      let adj = c.damp * slope * (c.close - c.tf);
      if (isFinite(c.sigmaMin)) { const cap = spot * c.sigmaMin * Math.sqrt(Math.max(0, c.close - c.tf) / 60); adj = Math.max(-cap, Math.min(cap, adj)); } // never move more than 1 sigma
      return spot + adj;
    }
    const m = F.METHODS.find(x => x.id === id); if (!m || !m.deg) return null;
    const x0 = c.tf - c.hist * 3600; let lo = 0; { let a = 0, b = c.xs.length; while (a < b) { const mid = (a + b) >> 1; if (c.xs[mid] < x0) a = mid + 1; else b = mid; } lo = a; }
    const fx = c.xs.slice(lo), fy = c.ys.slice(lo);
    const fit = U.polyfit(fx, fy, m.deg); if (!fit) return null;
    const v = U.polyval(fit, c.close); return isFinite(v) ? v : null;
  };
  // polynomial fit (degree deg) over the last winMin minutes of history, evaluated at `close`; null if the fit fails or data is short
  F.polyCenter = function (xs, ys, tf, close, winMin, deg) {
    const x0 = tf - winMin * 60; let a = 0, b = xs.length; while (a < b) { const m = (a + b) >> 1; if (xs[m] < x0) a = m + 1; else b = m; }
    if (xs.length - a < Math.max(deg + 2, winMin * 0.6)) return null;
    const fit = U.polyfit(xs.slice(a), ys.slice(a), deg); if (!fit) return null;
    const v = U.polyval(fit, close); return isFinite(v) ? v : null;
  };
  // exponential moving average of the closes (span in minutes) at the end of the series
  F.ema = function (ys, span) { const al = 2 / (span + 1); let e = ys[0]; for (let i = 1; i < ys.length; i++) e += al * (ys[i] - e); return e; };
  F.sma = function (ys, span) { const n = Math.min(span, ys.length); let s = 0; for (let i = ys.length - n; i < ys.length; i++) s += ys[i]; return s / n; };
  F.dist = (center, sigmaMin, Tsec, lockedAvg) => M.dist({ S: center, Tsec, sigmaMin, pDir: 0.5, family: 'normal', lockedAvg });
  // probability bands for the price path from tf to close, centred on a straight path from spot to the forecast.
  // Uses horizon variance with the 60-second averaging reduction at the close (T-40s effective horizon).
  F.bands = function (spot, forecast, tf, close, sigmaMin, n) {
    const T = close - tf, z50 = U.normInv(0.75), z80 = U.normInv(0.9), b50 = [], b80 = [];
    for (let i = 0; i <= n; i++) {
      const tau = T * i / n, c = spot + (forecast - spot) * i / n;
      const teff = T >= 90 ? (tau / 60) * (1 - (40 / T) * (tau / T)) : tau / 60;
      const s = sigmaMin * Math.sqrt(Math.max(0, teff)), x = tf + tau;
      b50.push([x, c * Math.exp(-z50 * s), c * Math.exp(z50 * s)]); b80.push([x, c * Math.exp(-z80 * s), c * Math.exp(z80 * s)]);
    }
    return { b50, b80 };
  };

  // ---------- walk-forward backtest ----------
  // cfg: {mode:'m15'|'h1', xs, ys (dense 1-min close series, x = bar start + 60), endAt(closeTs) -> settlement-proxy ending or null,
  //       nowTs, hours, look, damp, volScale}
  F.Backtest = function (cfg) {
    const mode = cfg.mode, step = mode === 'h1' ? 3600 : 900, leads = cfg.leads || F.DEF.leads[mode];
    const hist = F.DEF.hist[mode], look = cfg.look || F.DEF.look[mode], damp = cfg.damp == null ? F.DEF.damp : cfg.damp;
    const volWin = F.DEF.volWin[mode], inc = F.DEF.strikeInc[mode], vs = cfg.volScale || 1;
    const lastClose = Math.floor(cfg.nowTs / step) * step, nBlocks = Math.round(cfg.hours * 3600 / step);
    const samples = [];
    for (let b = 0; b < nBlocks; b++) for (const L of leads) samples.push({ C: lastClose - b * step, L });
    const ids = F.METHODS.map(m => m.id);
    const agg = {}, key = L => String(L);
    const mk = () => { const o = { n: 0, abs: 0, absPct: 0, sq: 0, hit: 0, dirN: 0 }; return o; };
    for (const L of ['all'].concat(leads)) { agg[key(L)] = { methods: {}, vol: { trend: { nK: 0, brier: 0, ll: 0, nS: 0, c50: 0, c80: 0 }, spot: { nK: 0, brier: 0, ll: 0, nS: 0, c50: 0, c80: 0 } }, samples: 0 }; for (const id of ids) agg[key(L)].methods[id] = mk(); }
    const xs = cfg.xs, ys = cfg.ys; let pos = 0, skipped = 0;
    const upper = tf => { let a = 0, b = xs.length; while (a < b) { const m = (a + b) >> 1; if (xs[m] <= tf) a = m + 1; else b = m; } return a - 1; };
    const lowerIdx = x => { let a = 0, b = xs.length; while (a < b) { const m = (a + b) >> 1; if (xs[m] < x) a = m + 1; else b = m; } return a; };
    function one(s) {
      const tf = s.C - s.L * 60, end = cfg.endAt(s.C); if (end == null) return false;
      const hi = upper(tf); if (hi < 0 || xs[hi] < tf - 120) return false;
      const lo = lowerIdx(tf - hist * 3600); if (hi - lo + 1 < hist * 60 * 0.8) return false;
      // history slices end at index hi (time <= tf): nothing after tf is visible to any forecast below
      const hx = xs.slice(lo, hi + 1), hy = ys.slice(lo, hi + 1), spot = hy[hy.length - 1];
      const sig = F.sigmaMin(hx, hy, volWin) * vs; if (!isFinite(sig)) return false;
      const ctx = { xs: hx, ys: hy, tf, close: s.C, spot, look, damp, hist, sigmaMin: sig };
      const centers = {}; for (const id of ids) centers[id] = F.center(id, ctx);
      if (cfg.trace) cfg.trace.push({ C: s.C, L: s.L, tf, sig, centers });
      const sets = [agg.all, agg[key(s.L)]];
      for (const A of sets) {
        A.samples++;
        for (const id of ids) {
          const f = centers[id]; if (f == null) continue; const a = A.methods[id], e = f - end;
          a.n++; a.abs += Math.abs(e); a.absPct += Math.abs(e) / end * 100; a.sq += e * e;
          const act = end - spot, pr = f - spot;
          if (act !== 0 && id !== 'spot') { a.dirN++; if (Math.sign(act) === Math.sign(pr) && pr !== 0) a.hit++; }
        }
      }
      // probabilistic scoring of the vol model (centre = trend forecast, and centre = spot)
      const T = s.C - tf, base = Math.round(spot / inc) * inc;
      for (const [nm, ctr] of [['trend', centers.trend], ['spot', spot]]) {
        const d = F.dist(ctr, sig, T, null), q = p => d.quantile(p);
        const in50 = end >= q(0.25) && end <= q(0.75), in80 = end >= q(0.1) && end <= q(0.9);
        for (const A of sets) {
          const v = A.vol[nm]; v.nS++; if (in50) v.c50++; if (in80) v.c80++;
          for (let k = -2; k <= 2; k++) {
            const K = base + k * inc; let p = d.probAbove(K); p = Math.min(0.999, Math.max(0.001, p)); const y = end > K ? 1 : 0;
            v.nK++; v.brier += (p - y) * (p - y); v.ll += -(y ? Math.log(p) : Math.log(1 - p));
          }
        }
      }
      return true;
    }
    return {
      total: samples.length,
      get done() { return pos; },
      get skipped() { return skipped; },
      step(maxMs) { const t0 = Date.now(); while (pos < samples.length && Date.now() - t0 < maxMs) { if (!one(samples[pos++])) skipped++; } return pos >= samples.length; },
      table(leadKey) {
        const A = agg[key(leadKey || 'all')]; if (!A) return [];
        const rows = [], spotA = A.methods.spot;
        const spotMae = spotA.n ? spotA.abs / spotA.n : null;
        for (const m of F.METHODS) {
          const a = A.methods[m.id]; if (!a.n) { rows.push({ id: m.id, name: m.name, n: 0 }); continue; }
          rows.push({ id: m.id, name: m.name, n: a.n, mae: a.abs / a.n, maePct: a.absPct / a.n, rmse: Math.sqrt(a.sq / a.n), hit: a.dirN ? a.hit / a.dirN : null, dirN: a.dirN, vsSpot: spotMae ? (1 - (a.abs / a.n) / spotMae) * 100 : null });
        }
        const volRows = [['trend', 'Vol model (trend centre)'], ['spot', 'Vol model (spot centre)']].map(([nm, name]) => { const v = A.vol[nm]; return { id: 'vol-' + nm, name, vol: true, n: v.nS, nK: v.nK, brier: v.nK ? v.brier / v.nK : null, ll: v.nK ? v.ll / v.nK : null, c50: v.nS ? v.c50 / v.nS * 100 : null, c80: v.nS ? v.c80 / v.nS * 100 : null }; });
        return rows.concat(volRows);
      },
      leads
    };
  };
  KB.F = F;
})(window.KB);
