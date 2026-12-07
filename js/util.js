/* KalshiBTC — math, time and formatting helpers (global namespace KB) */
window.KB = window.KB || {};
(function (KB) {
  const U = {};
  // ---------- math ----------
  U.erf = function (x) { // Abramowitz-Stegun 7.1.26 (|err| < 1.5e-7)
    const s = x < 0 ? -1 : 1; x = Math.abs(x);
    const t = 1 / (1 + 0.3275911 * x);
    const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
    return s * y;
  };
  U.normCdf = x => 0.5 * (1 + U.erf(x / Math.SQRT2));
  U.normPdf = x => Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
  U.normInv = function (p) { // Acklam
    if (p <= 0) return -Infinity; if (p >= 1) return Infinity;
    const a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02, 1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
    const b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02, 6.680131188771972e+01, -1.328068155288572e+01];
    const c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00, -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
    const d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];
    const pl = 0.02425; let q, r;
    if (p < pl) { q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
    if (p > 1 - pl) { q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
    q = p - 0.5; r = q * q;
    return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  };
  U.lgamma = function (x) { // Lanczos
    const g = 7, cf = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
    if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - U.lgamma(1 - x);
    x -= 1; let a = cf[0]; const t = x + g + 0.5;
    for (let i = 1; i < g + 2; i++) a += cf[i] / (x + i);
    return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
  };
  function betacf(a, b, x) {
    const MAXIT = 200, EPS = 3e-14, FPMIN = 1e-300;
    let qab = a + b, qap = a + 1, qam = a - 1, c = 1, d = 1 - qab * x / qap;
    if (Math.abs(d) < FPMIN) d = FPMIN; d = 1 / d; let h = d;
    for (let m = 1; m <= MAXIT; m++) {
      const m2 = 2 * m; let aa = m * (b - m) * x / ((qam + m2) * (a + m2));
      d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN; c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN; d = 1 / d; h *= d * c;
      aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
      d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN; c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN; d = 1 / d;
      const del = d * c; h *= del; if (Math.abs(del - 1) < EPS) break;
    }
    return h;
  }
  U.ibeta = function (x, a, b) {
    if (x <= 0) return 0; if (x >= 1) return 1;
    const bt = Math.exp(U.lgamma(a + b) - U.lgamma(a) - U.lgamma(b) + a * Math.log(x) + b * Math.log(1 - x));
    return x < (a + 1) / (a + b + 2) ? bt * betacf(a, b, x) / a : 1 - bt * betacf(b, a, 1 - x) / b;
  };
  U.tCdf = function (t, nu) {
    const x = nu / (nu + t * t); const tail = 0.5 * U.ibeta(x, nu / 2, 0.5);
    return t >= 0 ? 1 - tail : tail;
  };
  U.tPdf = (t, nu) => Math.exp(U.lgamma((nu + 1) / 2) - U.lgamma(nu / 2)) / Math.sqrt(nu * Math.PI) * Math.pow(1 + t * t / nu, -(nu + 1) / 2);
  // Standardized (unit-variance) family helpers
  U.family = function (name, nu) {
    if (name === 'student' && nu > 2) {
      const sc = Math.sqrt((nu - 2) / nu);
      const cdf = z => U.tCdf(z / sc, nu);
      return {
        cdf, pdf: z => U.tPdf(z / sc, nu) / sc,
        inv: p => { if (p <= 0) return -Infinity; if (p >= 1) return Infinity; let lo = -60, hi = 60; for (let i = 0; i < 80; i++) { const mid = (lo + hi) / 2; if (cdf(mid) < p) lo = mid; else hi = mid; } return (lo + hi) / 2; }
      };
    }
    return { cdf: U.normCdf, pdf: U.normPdf, inv: U.normInv };
  };
  U.clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  U.logit = p => Math.log(p / (1 - p));
  U.sigmoid = x => 1 / (1 + Math.exp(-x));
  U.mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN;
  U.rms = a => a.length ? Math.sqrt(a.reduce((s, x) => s + x * x, 0) / a.length) : NaN;
  U.std = a => { if (a.length < 2) return NaN; const m = U.mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) * (x - m), 0) / (a.length - 1)); };
  U.ema = function (vals, n) { const k = 2 / (n + 1); const out = []; let e = null; for (const v of vals) { e = e == null ? v : v * k + e * (1 - k); out.push(e); } return out; };
  U.linreg = function (xs, ys) { const n = xs.length; if (n < 2) return null; const mx = U.mean(xs), my = U.mean(ys); let sxy = 0, sxx = 0; for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; } const b = sxx ? sxy / sxx : 0; return { a: my - b * mx, b }; };

  // Least-squares polynomial: y ≈ sum_{k=0..deg} a_k * ((x-x0)/sx)^k
  U.solve = function (A, b) {
    const n = b.length; const M = A.map((row, i) => row.slice().concat([b[i]]));
    for (let k = 0; k < n; k++) {
      let piv = k; for (let i = k + 1; i < n; i++) if (Math.abs(M[i][k]) > Math.abs(M[piv][k])) piv = i;
      [M[k], M[piv]] = [M[piv], M[k]];
      if (Math.abs(M[k][k]) < 1e-18) return null;
      for (let i = k + 1; i < n; i++) { const f = M[i][k] / M[k][k]; for (let j = k; j <= n; j++) M[i][j] -= f * M[k][j]; }
    }
    const x = Array(n).fill(0);
    for (let i = n - 1; i >= 0; i--) { let s = M[i][n]; for (let j = i + 1; j < n; j++) s -= M[i][j] * x[j]; x[i] = s / M[i][i]; }
    return x;
  };
  U.polyfit = function (xs, ys, deg) {
    const m = xs.length; if (m < deg + 1 || deg < 1) return null;
    const x0 = U.mean(xs); let v = 0; for (const x of xs) v += (x - x0) * (x - x0); const sx = Math.sqrt(v / m) || 1;
    const p = deg + 1, ATA = Array.from({ length: p }, () => Array(p).fill(0)), ATy = Array(p).fill(0);
    for (let i = 0; i < m; i++) {
      const u = (xs[i] - x0) / sx; const row = new Array(p); let up = 1;
      for (let k = 0; k < p; k++) { row[k] = up; up *= u; }
      for (let r = 0; r < p; r++) { ATy[r] += row[r] * ys[i]; for (let c = 0; c < p; c++) ATA[r][c] += row[r] * row[c]; }
    }
    const coeff = U.solve(ATA, ATy); if (!coeff) return null;
    return { coeff, x0, sx, deg };
  };
  U.polyval = function (fit, x) {
    const u = (x - fit.x0) / fit.sx; let y = 0, up = 1;
    for (const a of fit.coeff) { y += a * up; up *= u; }
    return y;
  };
  U.r2 = function (ys, yhat) {
    const my = U.mean(ys); let ssRes = 0, ssTot = 0;
    for (let i = 0; i < ys.length; i++) { const d = ys[i] - yhat[i]; ssRes += d * d; const t = ys[i] - my; ssTot += t * t; }
    return ssTot < 1e-18 ? 1 : 1 - ssRes / ssTot;
  };


  // ---------- Kalshi fee (verified from Kalshi fee schedule, eff. July 7 2026) ----------
  // taker fee = roundup(M * 0.07 * C * P * (1-P)) to the centicent ($0.0001); M = series fee_multiplier (1 for KXBTCD / KXBTC15M)
  U.takerFeePerContract = function (P, C, M) {
    C = C || 100; M = M == null ? 1 : M;
    const raw = M * 0.07 * C * P * (1 - P);
    return Math.ceil(raw * 10000 - 1e-9) / 10000 / C;
  };

  // ---------- time (America/New_York) ----------
  const nyFmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  U.nyParts = function (tsSec) {
    const o = {}; for (const p of nyFmt.formatToParts(new Date(tsSec * 1000))) o[p.type] = p.value;
    return { y: +o.year, mo: +o.month, d: +o.day, h: +o.hour % 24, mi: +o.minute, s: +o.second };
  };
  U.nyOffsetSec = function (tsSec) { const p = U.nyParts(tsSec); const asUtc = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) / 1000; return asUtc - Math.floor(tsSec); };
  U.nyMidnight = function (tsSec) { const p = U.nyParts(tsSec); const off = U.nyOffsetSec(tsSec); return Date.UTC(p.y, p.mo - 1, p.d, 0, 0, 0) / 1000 - off; };
  U.nyHour = tsSec => U.nyParts(tsSec).h;
  U.fmtNyTime = function (tsSec, opts) { return new Date(tsSec * 1000).toLocaleTimeString('en-US', Object.assign({ timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }, opts || {})); };
  U.fmtNyDateTime = function (tsSec) { return new Date(tsSec * 1000).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); };
  U.fmtHourLabel = function (tsSec) { return new Date(tsSec * 1000).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric' }); };
  U.fmtCountdown = function (sec) { sec = Math.max(0, Math.floor(sec)); const m = Math.floor(sec / 60), s = sec % 60; return `${m}:${String(s).padStart(2, '0')}`; };
  // ---------- formatting ----------
  U.usd = (x, dp) => x == null || !isFinite(x) ? '—' : '$' + x.toLocaleString('en-US', { minimumFractionDigits: dp == null ? 2 : dp, maximumFractionDigits: dp == null ? 2 : dp });
  U.pct = (p, dp) => p == null || !isFinite(p) ? '—' : (p * 100).toFixed(dp == null ? 1 : dp) + '%';
  U.cents = p => p == null || !isFinite(p) ? '—' : (p * 100).toFixed(p * 100 % 1 ? 1 : 0) + '¢';
  U.pts = x => x == null || !isFinite(x) ? '—' : (x >= 0 ? '+' : '') + (x * 100).toFixed(1) + ' pts';
  U.signed = (x, dp) => x == null || !isFinite(x) ? '—' : (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(dp == null ? 2 : dp);
  U.esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  KB.U = U;
})(window.KB);
