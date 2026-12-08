/* KalshiBTC — market types (regimes) and same-time / weekday slot statistics for the Stats tab (pure functions).
   Input: an array of 15-minute BRTI-proxy endings px[i] at marks start + i*900 (null = missing).
   Every label at mark i uses only endings at marks <= i, so the type of a block is known at the block's start.
   Thresholds were set by percentile over a 360-day calibration history and frozen (see R.T and README). */
(function (KB) {
  const U = KB.U; const R = {};
  R.TYPES = [
    { id: 'steady', name: 'Steady', color: '#8b949e' },
    { id: 'variable', name: 'Variable (choppy)', color: '#d2a8ff' },
    { id: 'rising', name: 'Rising', color: '#3fb950' },
    { id: 'declining', name: 'Declining', color: '#f85149' },
    { id: 'lrc', name: 'Large-rise correction', color: '#e3b341' },
    { id: 'dc', name: 'Declining correction', color: '#58a6ff' }];
  R.NAME = Object.fromEntries(R.TYPES.map(t => [t.id, t.name]));
  R.COLOR = Object.fromEntries(R.TYPES.map(t => [t.id, t.color]));
  // FROZEN thresholds (calibrated 2026-12-08 over 360 days of Coinbase BTC-USD 15-min endings; see README "Market types").
  R.T = {
    RUN: 0.1054,      // large-rise correction: rise into the trailing-7d high (from the lowest point before it, within 7 d) >= +10.54% (P90)
    DROP: 0.1251,     // declining correction: drop into the trailing-7d low (from the highest point before it, within 7 d) >= 12.51% (P90)
    PULL: 0.015,     // ...and now pulled back from that high (bounced off that low) by at least 1.5%
    RETRACE: 0.5,    // ...but by no more than half of the run (otherwise it is no longer a correction)
    Z: 0.58,        // Rising / Declining: |z24| > 0.58, where z24 = 24h log return / trailing 7d realized daily vol, plus price vs a rising/falling 24h EMA
    VOL: 0.02001,    // Steady vs Variable: 24h realized daily vol (sqrt of summed squared 15-min log returns) below/above 2.00% (51st percentile)
    volQ: [0.003304, 0.007565, 0.01041, 0.01206, 0.01347, 0.01462, 0.01558, 0.01644, 0.01742, 0.01846, 0.01972, 0.02076, 0.02169, 0.0227, 0.02396, 0.02585, 0.02796, 0.03075, 0.03404, 0.04216, 0.114], // rv24 at percentiles 0,5,..,100
    calib: { days: 360, to: '2026-12-08', marks: 34560, freq: { steady: 31.7, variable: 15.9, rising: 18.4, declining: 21.6, lrc: 6.0, dc: 6.5 } }
  };
  const D = 96, W7 = 672, W3 = 288, A = 2 / (96 + 1);
  // per-mark features using data at marks <= i only
  R.features = function (px) {
    const n = px.length, p = new Float64Array(n), lr = new Float64Array(n), ok = new Uint8Array(n);
    let lastP = NaN;
    for (let i = 0; i < n; i++) { const v = px[i]; if (v != null && isFinite(v) && v > 0) { lastP = v; ok[i] = 1; } p[i] = lastP; }
    for (let i = 1; i < n; i++) lr[i] = isFinite(p[i]) && isFinite(p[i - 1]) ? Math.log(p[i] / p[i - 1]) : 0;
    const c2 = new Float64Array(n + 1); for (let i = 0; i < n; i++) c2[i + 1] = c2[i] + lr[i] * lr[i];
    const ema = new Float64Array(n); for (let i = 0; i < n; i++) ema[i] = i === 0 || !isFinite(ema[i - 1]) ? p[i] : ema[i - 1] + A * (p[i] - ema[i - 1]);
    const out = new Array(n).fill(null);
    for (let i = W7; i < n; i++) {
      if (!isFinite(p[i - W7])) continue;
      const rv24 = Math.sqrt(c2[i + 1] - c2[i + 1 - D]);                 // realized daily vol (last 24 h of 15-min returns)
      const sd7 = Math.sqrt((c2[i + 1] - c2[i + 1 - W7]) / 7);           // trailing realized daily vol (7-day average)
      const z24 = sd7 > 0 ? Math.log(p[i] / p[i - D]) / sd7 : 0;
      let H = -Infinity, Lb = Infinity, L = Infinity, Hb = -Infinity, runMin = Infinity, runMax = -Infinity, iH = 0, iL = 0;
      for (let k = i - W7; k <= i; k++) { const v = p[k]; if (v < runMin) runMin = v; if (v > runMax) runMax = v; if (v > H) { H = v; Lb = runMin; iH = k; } if (v < L) { L = v; Hb = runMax; iL = k; } }
      out[i] = { p: p[i], z24, rv24, sd7, r3: p[i] / p[i - W3] - 1, r7: p[i] / p[i - W7] - 1, H, L, iH, iL,
        runup: H / Lb - 1, pull: 1 - p[i] / H, retUp: H > Lb ? (H - p[i]) / (H - Lb) : 0,
        drop: 1 - L / Hb, bounce: p[i] / L - 1, retDn: Hb > L ? (p[i] - L) / (Hb - L) : 0,
        ema: ema[i], emaSlope: ema[i] - ema[i - 4], aboveEma: p[i] > ema[i] };
    }
    return out;
  };
  R.classify = function (f, T = R.T) {
    if (!f) return null;
    const lrc = f.runup >= T.RUN && f.pull >= T.PULL && f.retUp <= T.RETRACE;
    const dc = f.drop >= T.DROP && f.bounce >= T.PULL && f.retDn <= T.RETRACE;
    if (lrc && dc) return f.iH > f.iL ? 'lrc' : 'dc';                  // the more recent extreme decides
    if (lrc) return 'lrc'; if (dc) return 'dc';
    if (f.z24 > T.Z && f.aboveEma && f.emaSlope > 0) return 'rising';
    if (f.z24 < -T.Z && !f.aboveEma && f.emaSlope < 0) return 'declining';
    return f.rv24 < T.VOL ? 'steady' : 'variable';
  };
  R.labels = function (px, T = R.T) { const f = R.features(px); return { feats: f, lab: f.map(x => R.classify(x, T)) }; };
  // percentile of rv24 against the frozen calibration distribution
  R.volPct = function (rv) { const q = R.T.volQ; let k = 0; while (k < q.length && rv > q[k]) k++; if (k === 0) return 0; if (k === q.length) return 100; return Math.round((k - 1 + (rv - q[k - 1]) / (q[k] - q[k - 1])) / (q.length - 1) * 100); };
  R.matches = (lab, sel) => sel === 'all' ? lab != null : sel === 'sv' ? (lab === 'steady' || lab === 'variable') : lab === sel;
  // ---- statistics ----
  R.wilson = function (k, n, z = 1.96) { if (!n) return [0, 1]; const ph = k / n, d = 1 + z * z / n, c = (ph + z * z / (2 * n)) / d, h = z * Math.sqrt(ph * (1 - ph) / n + z * z / (4 * n * n)) / d; return [Math.max(0, c - h), Math.min(1, c + h)]; };
  const lfact = (() => { const t = [0]; for (let i = 1; i <= 20000; i++) t[i] = t[i - 1] + Math.log(i); return t; })();
  // exact two-sided binomial test of k successes in n against rate p0 (sum of outcomes no more likely than the observed one)
  R.pBinom = function (k, n, p0) {
    if (!n) return 1; p0 = Math.min(1 - 1e-9, Math.max(1e-9, p0));
    const lp = j => lfact[n] - lfact[j] - lfact[n - j] + j * Math.log(p0) + (n - j) * Math.log(1 - p0), obs = lp(k); let s = 0;
    for (let j = 0; j <= n; j++) { const v = lp(j); if (v <= obs + 1e-7) s += Math.exp(v); } return Math.min(1, s);
  };
  // Benjamini-Hochberg: returns q-values in the input order
  R.bh = function (ps) { const m = ps.length, o = ps.map((p, i) => [p, i]).sort((a, b) => a[0] - b[0]), q = new Array(m); let mn = 1; for (let r = m - 1; r >= 0; r--) { mn = Math.min(mn, o[r][0] * m / (r + 1)); q[o[r][1]] = mn; } return q; };
  // slot = ET time of day of the block's ending (15-min: 0..95, hourly: 0..23); weekday = ET weekday of the ending
  R.slotLabel = (slot, step) => { const mins = step === 3600 ? slot * 60 : slot * 15, h = Math.floor(mins / 60), m = mins % 60, h12 = h % 12 === 0 ? 12 : h % 12; return `${h12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
  R.slotOf = (ts, step) => { const q = U.nyParts(ts); return step === 3600 ? q.h : q.h * 4 + Math.floor(q.mi / 15); };
  R.weekdayOf = ts => { const q = U.nyParts(ts); return new Date(Date.UTC(q.y, q.mo - 1, q.d)).getUTCDay(); };
  // blocks: every completed block ending in (last - days*86400, last] whose type at block start matches sel.
  // data = {px, start} (15-min array); lab = labels for the 15-min marks; step = 900 | 3600
  R.blocks = function (data, lab, step, days, sel, last) {
    const out = [], k = step / 900, from = last - days * 86400;
    for (let i = k; i < data.px.length; i++) {
      const m = data.start + i * 900; if (m % step || m <= from || m > last) continue;
      const a = data.px[i - k], b = data.px[i]; if (a == null || b == null) continue;
      const t = lab[i - k]; if (!R.matches(t, sel)) continue;          // type at the block START
      out.push({ m, pct: (b - a) / a * 100, up: b > a, type: t, slot: R.slotOf(m, step), wd: R.weekdayOf(m) });
    }
    return out;
  };
  R.slotStats = function (blocks, step, wd) {
    const ns = step === 3600 ? 24 : 96, s = Array.from({ length: ns }, (_, slot) => ({ slot, label: R.slotLabel(slot, step), n: 0, up: 0, down: 0, sum: 0 }));
    for (const b of blocks) { if (wd != null && b.wd !== wd) continue; const x = s[b.slot]; x.n++; if (b.pct > 0) x.up++; else if (b.pct < 0) x.down++; x.sum += b.pct; }
    const N = s.reduce((a, x) => a + x.n, 0), base = N ? s.reduce((a, x) => a + x.up, 0) / N : 0.5;
    for (const x of s) {
      x.upPct = x.n ? x.up / x.n * 100 : null; x.downPct = x.n ? x.down / x.n * 100 : null; x.avg = x.n ? x.sum / x.n : null;
      x.ciUp = R.wilson(x.up, x.n); x.ciDown = R.wilson(x.down, x.n);
      x.pUp = R.pBinom(x.up, x.n, base); x.p50 = R.pBinom(x.up, x.n, 0.5); x.low = x.n < 10;
    }
    const tested = s.filter(x => x.n > 0), q = R.bh(tested.map(x => x.pUp)), q50 = R.bh(tested.map(x => x.p50));
    tested.forEach((x, i) => { x.q = q[i]; x.q50 = q50[i]; x.bonf = x.pUp < 0.05 / tested.length; x.bonf50 = x.p50 < 0.05 / tested.length; x.fdr = q[i] < 0.05; x.fdr50 = q50[i] < 0.05; });
    return { slots: s, base, N, tests: tested.length };
  };
  R.rank = function (ss, dir = 'up', top = 10) {
    const key = dir === 'up' ? x => x.ciUp[0] : x => x.ciDown[0];
    return ss.slots.filter(x => x.n > 0 && (dir === 'up' ? x.up / x.n > ss.base || x.up / x.n > 0.5 : x.down / x.n > 1 - ss.base || x.down / x.n > 0.5)).sort((a, b) => key(b) - key(a) || b.n - a.n).slice(0, top);
  };
  KB.R = R;
})(typeof window !== 'undefined' ? window.KB : globalThis.KB);
