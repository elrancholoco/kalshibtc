/* KalshiBTC — ensemble probability + bet rating for the 15-minute (KXBTC15M) contract, and its walk-forward check.
   Contract: "Up" = BRTI 60-second average at the close >= the BRTI average at the window start (the "price to beat").
   Each signal becomes a standardized feature z about the direction of the REMAINING move; a ridge-regularised logistic
   regression fitted on the last ~48 h of blocks gives each feature a skill-based weight (strong shrinkage, no intercept, so no single
   signal can dominate). The summed logit tilts the volatility-model distribution (M.dist drift), which then gives P(close >= strike).
   Pure functions: everything a forecast uses must be at or before tf. */
(function (KB) {
  const U = KB.U, M = KB.M, F = KB.F; const P = {};
  P.FEATURES = [
    { id: 'trend', name: 'Price + small trend' },
    { id: 'ema', name: 'Price vs 15-min EMA' },
    { id: 'cross', name: 'EMA 5 vs EMA 60 (momentum)' },
    { id: 'poly', name: 'Polynomial fit (best backtested)' },
    { id: 'tod', name: 'Same-time-of-day up rate' }
  ];
  P.CFG = { look: 45, damp: 0.4, volWin: 60, K_TOD: 60, tod_days: 30, lambda: 100, leads: [5, 10, 14], trainHours: 96, polyWin: 60, polyDeg: 2, refitHours: 6 };
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const logit = p => Math.log(p / (1 - p)), sigm = x => 1 / (1 + Math.exp(-x));

  // ET slot (0..95) of a mark timestamp
  P.slotOf = ts => { const q = U.nyParts(ts); return q.h * 4 + Math.floor(q.mi / 15); };
  // todHist: Map slot -> ascending [[markTs, pctChange]] ; px: Map markTs -> price
  P.buildTodHist = function (px) {
    const marks = [...px.keys()].sort((a, b) => a - b), h = new Map();
    for (let i = 1; i < marks.length; i++) {
      const m = marks[i]; if (m - marks[i - 1] !== 900) continue; const a = px.get(m - 900), b = px.get(m); if (!a || !b) continue;
      const sl = P.slotOf(m); if (!h.has(sl)) h.set(sl, []); h.get(sl).push([m, (b - a) / a * 100]);
    }
    return h;
  };
  // shrunk up-rate of the same slot over the last nDays completed days before `beforeTs`
  P.todRate = function (todHist, slot, beforeTs, nDays, K) {
    const arr = todHist && todHist.get(slot); if (!arr) return { u: 0.5, n: 0, up: 0 };
    nDays = nDays || P.CFG.tod_days; K = K == null ? P.CFG.K_TOD : K;
    let hi = arr.length; while (hi > 0 && arr[hi - 1][0] >= beforeTs - 900) hi--; // only fully completed earlier days
    const lo = Math.max(0, hi - nDays); let up = 0; for (let i = lo; i < hi; i++) if (arr[i][1] > 0) up++;
    const n = hi - lo; return { u: (up + 0.5 * K) / (n + K), n, up };
  };

  // features at forecast time. hx/hy = 1-minute closes up to tf (ascending, last = spot); returns null when data is short.
  P.features = function (hx, hy, tf, close, opt) {
    const c = P.CFG, n = hx.length; if (n < 120) return null;
    const spot = hy[n - 1], sig = F.sigmaMin(hx, hy, c.volWin) * (opt.volScale || 1); if (!isFinite(sig)) return null;
    const T = close - tf, sT = spot * sig * Math.sqrt(Math.max(T - 40, 20) / 60);
    const slope = F.trendSlope(hx, hy, tf, opt.look || c.look), adj = (opt.damp == null ? c.damp : opt.damp) * slope * T;
    const e15 = F.ema(hy.slice(-90), 15), e5 = F.ema(hy.slice(-30), 5), e60 = F.ema(hy.slice(-360), 60);
    const pc = F.polyCenter(hx, hy, tf, close, opt.polyWin || c.polyWin, opt.polyDeg || c.polyDeg);
    const z = {
      trend: clamp(adj / sT, -3, 3),
      ema: clamp((spot - e15) / (spot * sig * Math.sqrt(15)), -3, 3),
      cross: clamp((e5 - e60) / (spot * sig * Math.sqrt(30)), -3, 3),
      poly: pc == null ? 0 : clamp((pc - spot) / sT, -2, 2),
      tod: opt.tod ? logit(clamp(opt.tod.u, 0.05, 0.95)) : 0
    };
    return { z, spot, sig, T, sT, adj, polyC: pc, ema15: e15, ema5: e5, ema60: e60, slope };
  };

  // ridge logistic regression, no intercept: X rows of feature vectors, y 0/1. returns {beta (on standardized features), sd}
  P.fit = function (rows, ys, ids, lambda) {
    const k = ids.length, n = rows.length; if (n < 60) return null;
    const sd = ids.map(id => { let s = 0; for (const r of rows) s += r[id] * r[id]; return Math.sqrt(s / n) || 1; });
    const X = rows.map(r => ids.map((id, j) => r[id] / sd[j]));
    let b = new Array(k).fill(0);
    for (let it = 0; it < 25; it++) {
      const g = new Array(k).fill(0), H = Array.from({ length: k }, () => new Array(k).fill(0));
      for (let i = 0; i < n; i++) {
        let eta = 0; for (let j = 0; j < k; j++) eta += b[j] * X[i][j]; const p = sigm(eta), w = Math.max(1e-6, p * (1 - p)), r = ys[i] - p;
        for (let j = 0; j < k; j++) { g[j] += X[i][j] * r; for (let l = 0; l < k; l++) H[j][l] += w * X[i][j] * X[i][l]; }
      }
      for (let j = 0; j < k; j++) { g[j] -= lambda * b[j]; H[j][j] += lambda; }
      const d = U.solve(H, g); if (!d) break;
      let mx = 0; for (let j = 0; j < k; j++) { b[j] += d[j]; mx = Math.max(mx, Math.abs(d[j])); } if (mx < 1e-6) break;
    }
    return { beta: b, sd, ids, n };
  };
  P.eta = (model, z) => { let e = 0; model.ids.forEach((id, j) => { e += model.beta[j] * z[id] / model.sd[j]; }); return e; };
  P.contributions = (model, z) => model.ids.map((id, j) => ({ id, z: z[id], beta: model.beta[j], c: model.beta[j] * z[id] / model.sd[j] }));

  // P(close >= strike) from spot (+basis), vol, time left and a direction probability pDir for the remaining move
  P.probUp = function (f, strike, pDir, basis, lockedAvg) {
    const d = M.dist({ S: f.spot + (basis || 0), Tsec: f.T, sigmaMin: f.sig, pDir: clamp(pDir, 0.02, 0.98), family: 'normal', lockedAvg });
    return d.probAbove(strike);
  };

  // ---------- training samples + walk-forward ----------
  // data: {xs, ys (dense 1-min closes), endAt(markTs) -> ending, tod: todHist}
  P.sample = function (data, C, L, opt) {
    const tf = C - L * 60, strike = data.endAt(C - 900), end = data.endAt(C); if (strike == null || end == null) return null;
    let a = 0, b = data.xs.length; while (a < b) { const m = (a + b) >> 1; if (data.xs[m] <= tf) a = m + 1; else b = m; } const hi = a - 1;
    if (hi < 400 || data.xs[hi] < tf - 120) return null;
    const lo = Math.max(0, hi - 360 + 1);   // 6 h of history ending at tf (nothing after tf is visible)
    const hx = data.xs.slice(lo, hi + 1), hy = data.ys.slice(lo, hi + 1);
    const tod = P.todRate(data.tod, P.slotOf(C), C - 900, P.CFG.tod_days);
    const f = P.features(hx, hy, tf, C, Object.assign({ tod }, opt || {})); if (!f) return null;
    return { f, C, L, tf, strike, end, up: end >= strike ? 1 : 0, dirUp: end >= f.spot ? 1 : 0, tod };
  };
  P.trainModel = function (samples) {
    const ids = P.FEATURES.map(x => x.id);
    return P.fit(samples.map(s => s.f.z), samples.map(s => s.dirUp), ids, P.CFG.lambda);
  };
  P.predictSample = function (model, s) {
    const eta = model ? P.eta(model, s.f.z) : 0, pDir = sigm(eta);
    return { ens: P.probUp(s.f, s.strike, pDir), spot: P.probUp(s.f, s.strike, 0.5), trend: P.probUp(s.f, s.strike, U.normCdf(s.f.z.trend)), eta };
  };
  const bri = (p, y) => (p - y) * (p - y), ll = (p, y) => { p = clamp(p, 0.001, 0.999); return -(y ? Math.log(p) : Math.log(1 - p)); };
  // returns a stepper: .step(ms) -> done?, .result()
  P.WalkForward = function (cfg) {
    const data = cfg.data, lastC = Math.floor(cfg.nowTs / 900) * 900, nBlocks = Math.round(cfg.testHours * 3600 / 900), leads = P.CFG.leads;
    const trainBlocks = Math.round(P.CFG.trainHours * 3600 / 900), refit = P.CFG.refitHours * 3600;
    const tests = []; for (let b = nBlocks - 1; b >= 0; b--) for (const L of leads) tests.push({ C: lastC - b * 900, L });   // oldest first
    let pos = 0, model = null, modelAt = -1e18, nFit = 0, skipped = 0;
    const acc = { ens: [0, 0, 0], spot: [0, 0, 0], trend: [0, 0, 0] }, bins = Array.from({ length: 10 }, () => ({ n: 0, p: 0, y: 0 })), coefs = [];
    const per = {}; for (const L of leads) per[L] = { ens: [0, 0, 0], spot: [0, 0, 0] };
    let sum50 = [0, 0], nn = 0;
    function refitAt(t) {
      const lastTrainC = Math.floor((t - 1800) / 900) * 900, rows = [];
      for (let b = 0; b < trainBlocks; b++) for (const L of leads) { const C = lastTrainC - b * 900; if (C + 60 > t) continue; const s = P.sample(data, C, L, cfg.opt); if (s) rows.push(s); }
      const m = P.trainModel(rows); if (m) { model = m; modelAt = t; nFit++; coefs.push({ t, beta: m.beta.slice(), n: m.n }); }
    }
    return {
      total: tests.length, get done() { return pos; }, get skipped() { return skipped; },
      step(ms) {
        const t0 = Date.now();
        while (pos < tests.length && Date.now() - t0 < ms) {
          const tt = tests[pos++], tf = tt.C - tt.L * 60;
          if (tf - modelAt >= refit || !model) refitAt(tf);              // weights come only from blocks that ended before tf
          const s = P.sample(data, tt.C, tt.L, cfg.opt); if (!s || !model) { skipped++; continue; }
          const pr = P.predictSample(model, s); nn++;
          for (const k of ['ens', 'spot', 'trend']) { const a = acc[k]; a[0] += bri(pr[k], s.up); a[1] += ll(pr[k], s.up); a[2]++; }
          for (const k of ['ens', 'spot']) { const a = per[tt.L][k]; a[0] += bri(pr[k], s.up); a[1] += ll(pr[k], s.up); a[2]++; }
          const bi = Math.min(9, Math.floor(pr.ens * 10)); bins[bi].n++; bins[bi].p += pr.ens; bins[bi].y += s.up;
          sum50[0] += bri(0.5, s.up); sum50[1] += ll(0.5, s.up);
        }
        return pos >= tests.length;
      },
      result() {
        const f = a => a[2] ? { brier: a[0] / a[2], ll: a[1] / a[2], n: a[2] } : null;
        return { n: nn, nFit, skipped, ens: f(acc.ens), spot: f(acc.spot), trend: f(acc.trend), coin: nn ? { brier: sum50[0] / nn, ll: sum50[1] / nn, n: nn } : null,
          per: Object.fromEntries(leads.map(L => [L, { ens: f(per[L].ens), spot: f(per[L].spot) }])), bins: bins.map((b, i) => ({ lo: i / 10, n: b.n, p: b.n ? b.p / b.n : null, y: b.n ? b.y / b.n : null })), model, coefs };
      }
    };
  };

  // chunkable trainer: fits the weights from the blocks that ended before t (blocks closing after t - 30 min are excluded)
  P.Trainer = function (data, t, opt) {
    const lastTrainC = Math.floor((t - 1800) / 900) * 900, n = Math.round(P.CFG.trainHours * 3600 / 900), jobs = [], rows = [];
    for (let b = 0; b < n; b++) for (const L of P.CFG.leads) jobs.push([lastTrainC - b * 900, L]);
    let pos = 0;
    return { total: jobs.length, get done() { return pos; },
      step(ms) { const t0 = Date.now(); while (pos < jobs.length && Date.now() - t0 < ms) { const j = jobs[pos++], s = P.sample(data, j[0], j[1], opt); if (s) rows.push(s); } return pos >= jobs.length; },
      model() { return P.trainModel(rows); }, rows };
  };
  // ---------- bet rating ----------
  // pUp: ensemble P(Up); q: market {yesAsk, noAsk}; fee(price) -> per-contract fee; agree: 0..1 share of independent signals on the pick's side
  P.rate = function (pUp, q, fee, agree) {
    if (pUp == null) return null;
    const opts = [];
    if (q && q.yesAsk > 0 && q.yesAsk < 1) opts.push({ side: 'UP', p: pUp, price: q.yesAsk, fee: fee(q.yesAsk), edge: pUp - q.yesAsk - fee(q.yesAsk) });
    if (q && q.noAsk > 0 && q.noAsk < 1) opts.push({ side: 'DOWN', p: 1 - pUp, price: q.noAsk, fee: fee(q.noAsk), edge: (1 - pUp) - q.noAsk - fee(q.noAsk) });
    if (!opts.length) return { rating: null, why: 'No Kalshi quote available' };
    opts.sort((a, b) => b.edge - a.edge); const b = opts[0];
    const ag = agree == null ? 0.5 : agree[b.side] == null ? 0.5 : agree[b.side];
    const sEdge = 1 + 4 * clamp(b.edge / 0.10, 0, 1);              // 10 pts of fee-adjusted edge = 5
    const fAgree = 0.5 + 0.5 * ag, fConf = clamp(Math.abs(pUp - 0.5) / 0.15, 0.5, 1);
    const raw = 1 + (sEdge - 1) * fAgree * fConf;
    const rating = b.edge <= 0 ? 1 : clamp(Math.round(raw), 1, 5);
    return { rating, raw, best: b, all: opts, agree: ag, fAgree, fConf, sEdge, side: rating >= 3 ? b.side : null };
  };
  KB.P = P;
})(window.KB);
