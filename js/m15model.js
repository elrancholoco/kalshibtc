/* KalshiBTC — comprehensive 15-minute (KXBTC15M) Up/Down model: feature builder + per-minute logistic scorer.
   Every feature uses only data at or before the decision time tf (no lookahead). The same code runs in the browser
   (live) and in Node (walk-forward research script, see README "15-min comprehensive model").
   Series: S = { t0, cl: closes by 1-minute bar END time t0 + 60k (forward-filled), sig24 optional }.
   Block context (per contract, known at the block start): prev block returns/streak, same-time and weekday x slot up
   rates from earlier days only, market type at the block start.
   Coefficients (one ridge-logistic model per elapsed minute 0..14) live in KB.M15COEF (js/m15coef.js). */
(function (KB) {
  const MM = {};
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const logit = p => Math.log(p / (1 - p));
  // feature groups (ids must match the coefficient file)
  MM.GROUPS = {
    vol: ['lv', 'vr', 'lvvr'],
    mom: ['m1', 'm5', 'm15', 'm30', 'm60'],
    ema: ['ema15', 'cross', 'e60s'],
    poly: ['lin30', 'q60'],
    z: ['z1h', 'z4h', 'z24h'],
    prev: ['pb1', 'pb2', 'streak'],
    tod: ['t7', 't30', 't90', 't180'],
    wd: ['wds'],
    vflow: ['upv15', 'upv60', 'vwm15', 'vz15'],
    type: ['ty_rising', 'ty_declining', 'ty_lrc', 'ty_dc', 'ty_variable']
  };
  MM.GROUP_NAMES = { vol: 'Distance from price to beat (volatility bands)', mom: 'Momentum (1/5/15/30/60 min)', ema: 'EMA 15 / EMA 5×60 cross / EMA 60 slope', poly: 'Polynomial fits (30-min linear, 60-min quadratic)', z: 'Z-scores 1h / 4h / 24h', prev: 'Previous blocks & streak', tod: 'Same-time up rate 7/30/90/180 d', wd: 'Weekday × time-slot up rate', type: 'Market type', vflow: 'Coinbase volume flow (up-volume share 15/60 min, volume-weighted momentum, volume level)' };
  MM.FEAT_NAMES = { lv: 'Volatility-band probability (log-odds)', vr: 'Vol ratio 1h/24h', lvvr: 'Vol-band × vol ratio', m1: 'Momentum 1 min', m5: 'Momentum 5 min', m15: 'Momentum 15 min', m30: 'Momentum 30 min', m60: 'Momentum 60 min', ema15: 'Price vs EMA 15', cross: 'EMA 5 − EMA 60', e60s: 'EMA 60 slope', lin30: '30-min linear fit', q60: '60-min quadratic fit', z1h: 'Z 1h', z4h: 'Z 4h', z24h: 'Z 24h', pb1: 'Previous block', pb2: 'Block before that', streak: 'Up/down streak', t7: 'Same time 7 d', t30: 'Same time 30 d', t90: 'Same time 90 d', t180: 'Same time 180 d', wds: 'Weekday × slot', ty_rising: 'Type: Rising', ty_declining: 'Type: Declining', ty_lrc: 'Type: Large-rise correction', ty_dc: 'Type: Declining correction', ty_variable: 'Type: Variable', upv15: 'Up-volume share 15 min', upv60: 'Up-volume share 60 min', vwm15: 'Volume-weighted momentum 15 min', vz15: 'Volume 15 min vs 24 h avg' };
  MM.ALL = Object.values(MM.GROUPS).flat();
  // shipped feature selection (walk-forward chosen); vflow added 2026-12-09
  MM.SEL = ['lv', 'vr', 'lvvr', ...MM.GROUPS.mom, ...MM.GROUPS.ema, ...MM.GROUPS.prev, ...MM.GROUPS.poly, ...MM.GROUPS.vflow];
  MM.normCdf = x => { const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989422804 * Math.exp(-x * x / 2), p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return x > 0 ? 1 - p : p; };

  // realized per-minute log vol over the last w returns ending at index k
  MM.sig = function (cl, k, w) { let s = 0, n = 0; for (let i = Math.max(1, k - w + 1); i <= k; i++) { const a = cl[i - 1], b = cl[i]; if (a > 0 && b > 0) { const r = Math.log(b / a); s += r * r; n++; } } return n >= Math.min(10, w) ? Math.sqrt(s / n) : NaN; };
  function ema(cl, k, span, len) { const al = 2 / (span + 1); let e = cl[Math.max(0, k - len + 1)]; for (let i = Math.max(0, k - len + 1) + 1; i <= k; i++) e += al * (cl[i] - e); return e; }
  // least squares on x = -w+1..0 (minutes), returns {b0 (value at 0), b1 (per minute), b2}
  function polyAt(cl, k, w, deg) {
    const n = Math.min(w, k + 1); let S = [0, 0, 0, 0, 0], T = [0, 0, 0];
    for (let j = 0; j < n; j++) { const x = -j, y = cl[k - j]; let p = 1; for (let d = 0; d <= 4; d++) { S[d] += p; if (d <= 2) T[d] += p * y; p *= x; } }
    if (deg === 1) { const det = S[0] * S[2] - S[1] * S[1]; if (!det) return null; return { b0: (T[0] * S[2] - S[1] * T[1]) / det, b1: (S[0] * T[1] - S[1] * T[0]) / det, b2: 0 }; }
    const A = [[S[0], S[1], S[2]], [S[1], S[2], S[3]], [S[2], S[3], S[4]]], b = T.slice();
    for (let c = 0; c < 3; c++) { let p = c; for (let r = c + 1; r < 3; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r; [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]]; if (Math.abs(A[c][c]) < 1e-12) return null; for (let r = c + 1; r < 3; r++) { const f = A[r][c] / A[c][c]; for (let q = c; q < 3; q++) A[r][q] -= f * A[c][q]; b[r] -= f * b[c]; } }
    const x2 = b[2] / A[2][2], x1 = (b[1] - A[1][2] * x2) / A[1][1], x0 = (b[0] - A[0][1] * x1 - A[0][2] * x2) / A[0][0];
    return { b0: x0, b1: x1, b2: x2 };
  }
  // shrunk up-rate -> logit; K pseudo-counts at 50%
  MM.rateLogit = (up, n, K) => logit(clamp((up + 0.5 * K) / (n + K), 0.02, 0.98));
  MM.K_TOD = 20; MM.K_WD = 20;
  // block context: ctx = {prev: [ret1, ret2] (fractional block returns), streak (signed), tod: {t7:[up,n],...}, wd:[up,n], type}
  MM.blockFeats = function (ctx, sig60) {
    const s15 = sig60 * Math.sqrt(15), f = {};
    f.pb1 = ctx.prev && isFinite(ctx.prev[0]) ? clamp(Math.log(1 + ctx.prev[0]) / s15, -4, 4) : 0;
    f.pb2 = ctx.prev && isFinite(ctx.prev[1]) ? clamp(Math.log(1 + ctx.prev[1]) / s15, -4, 4) : 0;
    f.streak = clamp(ctx.streak || 0, -6, 6);
    for (const N of [7, 30, 90, 180]) { const r = ctx.tod && ctx.tod['t' + N]; f['t' + N] = r ? MM.rateLogit(r[0], r[1], MM.K_TOD) : 0; }
    f.wds = ctx.wd ? MM.rateLogit(ctx.wd[0], ctx.wd[1], MM.K_WD) : 0;
    for (const t of ['rising', 'declining', 'lrc', 'dc', 'variable']) f['ty_' + t] = ctx.type === t ? 1 : 0;
    return f;
  };
  // full feature vector at index k (last complete 1-minute bar, ends at tf), spot (may be live), strike, T seconds left
  // opt.zd: externally computed distance z (browser uses M.dist with the BRTI basis / locked average)
  MM.features = function (cl, k, spot, strike, Tsec, ctx, opt) {
    opt = opt || {};
    if (k < 1440 + 2) return null;
    const sig = MM.sig(cl, k, 60), sig24 = opt.sig24 || MM.sig(cl, k, 1440); if (!(sig > 0) || !(sig24 > 0)) return null;
    const Teff = Math.max(Tsec - 40, 20) / 60, sT = sig * Math.sqrt(Teff), lr = (a, b) => Math.log(a / b);
    const f = {};
    f.zd = opt.zd != null ? clamp(opt.zd, -8, 8) : clamp(lr(spot, strike) / sT, -8, 8);
    f.lv = logit(clamp(MM.normCdf(f.zd), 1e-4, 1 - 1e-4)); f.vr = clamp(Math.log(sig / sig24), -2, 2); f.lvvr = f.lv * f.vr;
    for (const m of [1, 5, 15, 30, 60]) f['m' + m] = clamp(lr(spot, cl[k - m]) / (sig * Math.sqrt(m)), -5, 5);
    const e15 = ema(cl, k, 15, 90), e5 = ema(cl, k, 5, 30), e60 = ema(cl, k, 60, 360), e60p = ema(cl, k - 15, 60, 360);
    f.ema15 = clamp(lr(spot, e15) / (sig * Math.sqrt(15)), -5, 5);
    f.cross = clamp(lr(e5, e60) / (sig * Math.sqrt(30)), -5, 5);
    f.e60s = clamp(lr(e60, e60p) / (sig * Math.sqrt(15)), -5, 5);
    const l30 = polyAt(cl, k, 30, 1), q60 = polyAt(cl, k, 60, 2), Tm = Tsec / 60;
    f.lin30 = l30 ? clamp((l30.b1 * Tm) / (spot * sT), -4, 4) : 0;
    f.q60 = q60 ? clamp((q60.b0 + q60.b1 * Tm + q60.b2 * Tm * Tm - spot) / (spot * sT), -4, 4) : 0;
    f.z1h = clamp(lr(spot, cl[k - 60]) / (sig24 * Math.sqrt(60)), -5, 5);
    f.z4h = clamp(lr(spot, cl[k - 240]) / (sig24 * Math.sqrt(240)), -5, 5);
    f.z24h = clamp(lr(spot, cl[k - 1440]) / (sig24 * Math.sqrt(1440)), -5, 5);
    Object.assign(f, MM.blockFeats(ctx || {}, sig));
    const vf = MX.vol({ cl, op: opt.op, v: opt.v }, k, sig); for (const id of MM.GROUPS.vflow) f[id] = vf[id] || 0;
    f._sig = sig; f._sig24 = sig24; f._sT = sT;
    return f;
  };
  // per-minute model: {ids, mu, sd, beta, b0}; returns {p, eta, parts:[{id, c}]}
  MM.score = function (mdl, f) {
    let eta = mdl.b0; const parts = [];
    mdl.ids.forEach((id, j) => { const c = mdl.beta[j] * (f[id] - mdl.mu[j]) / mdl.sd[j]; eta += c; parts.push({ id, c }); });
    return { p: 1 / (1 + Math.exp(-eta)), eta, parts };
  };
  MM.modelFor = (coef, e) => coef && coef.models ? coef.models[clamp(Math.round(e), 0, 14)] : null;
  // rating from the out-of-sample confidence buckets stored in the coefficient file
  MM.rate = function (coef, p) {
    const conf = Math.max(p, 1 - p), lv = (coef && coef.rating && coef.rating.levels) || [];
    let r = 1; for (const L of lv) if (conf >= L.min) r = L.r;
    return { rating: r, side: p >= 0.5 ? 'UP' : 'DOWN', conf, level: lv.find(L => L.r === r) || null };
  };
  // ---- KB.MX: longer-term trend + volume features (research + live). S = {cl, op, v} arrays by bar END index (forward-filled).
  const MX = { IDS: ['t120', 't240', 't720', 't1440', 'e240s', 'e1440s', 'pe1440', 'tdir', 'vz15', 'vz60', 'upv15', 'upv60', 'vwm15', 'spike'],
    GROUPS: { trend: ['t120', 't240', 't720', 't1440'], tema: ['e240s', 'e1440s', 'pe1440', 'tdir'], vlev: ['vz15', 'vz60', 'spike'], vflow: ['upv15', 'upv60', 'vwm15'] },
    NAMES: { t120: 'Trend 2 h', t240: 'Trend 4 h', t720: 'Trend 12 h', t1440: 'Trend 24 h', e240s: 'EMA 4 h slope', e1440s: 'EMA 24 h slope', pe1440: 'Price vs EMA 24 h', tdir: '24 h trend direction', vz15: 'Volume 15 min vs 24 h', vz60: 'Volume 60 min vs 24 h', upv15: 'Up-volume share 15 min', upv60: 'Up-volume share 60 min', vwm15: 'Volume-weighted momentum 15 min', spike: 'Volume spike (5 min)' } };
  MX.features = function (S, k, spot, Tsec, sig60) {
    const cl = S.cl, op = S.op, v = S.v; if (k < 1442) return null;
    const sig24 = MM.sig(cl, k, 1440); if (!(sig24 > 0)) return null; const sig = sig60 > 0 ? sig60 : MM.sig(cl, k, 60);
    const lr = (a, b) => Math.log(a / b), f = {};
    for (const m of [120, 240, 720, 1440]) f['t' + m] = clamp(lr(spot, cl[k - m]) / (sig24 * Math.sqrt(m)), -5, 5);
    const e240 = ema(cl, k, 240, Math.min(k, 1440)), e240p = ema(cl, k - 60, 240, Math.min(k - 60, 1440));
    const e1440 = ema(cl, k, 1440, Math.min(k, 2880)), e1440p = ema(cl, k - 240, 1440, Math.min(k - 240, 2880));
    f.e240s = clamp(lr(e240, e240p) / (sig24 * Math.sqrt(60)), -5, 5);
    f.e1440s = clamp(lr(e1440, e1440p) / (sig24 * Math.sqrt(240)), -5, 5);
    f.pe1440 = clamp(lr(spot, e1440) / (sig24 * Math.sqrt(1440)), -5, 5);
    f.tdir = spot >= cl[k - 1440] ? 1 : -1;
    Object.assign(f, MX.vol(S, k, sig));
    return f;
  };
  // volume features from Coinbase 1-min bars: S = {cl, op, v}; zeros when volume is unavailable
  MX.vol = function (S, k, sig) {
    const cl = S.cl, op = S.op, v = S.v, f = {};
    if (v && op && k >= 1442 && sig > 0) { let tot = 0; for (let i = k - 1439; i <= k; i++) tot += v[i] || 0; const per = tot / 1440, ok = per > 0;
      const sum = (a, b) => { let s = 0, u = 0, w = 0; for (let i = a; i <= b; i++) { const x = v[i] || 0; s += x; if (cl[i] >= op[i]) u += x; w += x * Math.log(cl[i] / cl[i - 1]); } return [s, u, w]; };
      const [s15, u15, w15] = sum(k - 14, k), [s60, u60] = sum(k - 59, k); let mx5 = 0; for (let i = k - 4; i <= k; i++) mx5 = Math.max(mx5, v[i] || 0);
      f.vz15 = ok ? clamp(Math.log((s15 / 15 + 1e-9) / per), -3, 3) : 0; f.vz60 = ok ? clamp(Math.log((s60 / 60 + 1e-9) / per), -3, 3) : 0;
      f.spike = ok ? clamp(Math.log((mx5 + 1e-9) / per), -3, 4) : 0;
      f.upv15 = s15 > 0 ? 2 * u15 / s15 - 1 : 0; f.upv60 = s60 > 0 ? 2 * u60 / s60 - 1 : 0;
      f.vwm15 = ok ? clamp(w15 / per / (sig * Math.sqrt(15)), -5, 5) : 0;
    } else for (const id of ['vz15', 'vz60', 'spike', 'upv15', 'upv60', 'vwm15']) f[id] = 0;
    return f;
  };
  KB.MX = MX;
  KB.MM = MM;
})(typeof window !== 'undefined' ? window.KB : globalThis.KB);
