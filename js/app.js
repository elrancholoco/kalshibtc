/* KalshiBTC — app state, polling, rendering */
(function (KB) {
  const { U, D, M, C } = KB; const $ = id => document.getElementById(id);
  // ---------- settings ----------
  const DEFAULTS = { family: 'normal', nu: 4, volWin: 60, volW: 0.5, useBasis: true, useCal: true, wMktAgree: 0.7, wMktDisagree: 0.4, edgeMode: 'blend', noisePts: 2, contracts: 100,
    baseline: 'prev', ladderHalf: 500, compare: true, range: '3H', overlays: { ema: true, reg: false, dayOpen: true, base: true, cone: true, brti: false }, m15Family: 'normal', m15VolWin: 30, endPoly: [3, 4], endInterval: 'm15', endHist: { m15: 6, h1: 24 }, endLines: { spot: false, trend: true }, endBands: true, endStripMethod: 'trend', trendLook: { m15: 45, h1: 180 }, trendDamp: 0.4, volScale: 1, btHours: { m15: 24, h1: 96 }, page: 'price' };
  const S = Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem('kbtc.settings') || '{}'));
  S.overlays = Object.assign({}, DEFAULTS.overlays, S.overlays || {});
  if (!Array.isArray(S.endPoly) || !S.endPoly.length) S.endPoly = DEFAULTS.endPoly.slice();
  S.endHist = Object.assign({}, DEFAULTS.endHist, S.endHist || {});
  S.endLines = Object.assign({}, DEFAULTS.endLines, S.endLines || {}); S.trendLook = Object.assign({}, DEFAULTS.trendLook, S.trendLook || {}); S.btHours = Object.assign({}, DEFAULTS.btHours, S.btHours || {});
  if (S.page === 'h6') S.page = 'endings'; // old route alias
  const pageFromHash = () => { let p = location.hash.slice(1); if (p === 'h6') p = 'endings'; return p; }; // #h6 is an alias for #endings
  const save = () => localStorage.setItem('kbtc.settings', JSON.stringify(S));
  // ---------- state ----------
  const st = { spot: null, spotTs: 0, samples: [], c1: [], c5: [], h1: [], clock: null, bt: null, cal: null, brti: null, hourly: null, m15: null, m15Candles: [], m15Session: [], basis: null, whatIf: null, err: {}, cur: null };
  window.KBTC = st; // for debugging

  // ---------- helpers ----------
  const ohlc4 = b => (b.open + b.high + b.low + b.close) / 4;
  const c1At = t => st.c1.find(b => b.t === t);
  function priceAt(ts) { // last known close at or before ts (1m, then 5m)
    for (let i = st.c1.length - 1; i >= 0; i--) if (st.c1[i].t + 60 <= ts) return st.c1[i].close;
    for (let i = st.c5.length - 1; i >= 0; i--) if (st.c5[i].t + 300 <= ts) return st.c5[i].close;
    return null;
  }
  function setErr(k, e) { st.err[k] = e ? String(e.message || e) : null; }
  function toast(msg) { const d = document.createElement('div'); d.className = 'toast'; d.innerHTML = msg; $('toasts').appendChild(d); setTimeout(() => d.remove(), 9000); }

  // ---------- loading ----------
  async function loadHistory() {
    const now = Math.floor(Date.now() / 1000);
    try {
      const c1 = await D.candles(60, now - 26 * 3600, now);
      const h1 = await D.candles(3600, now - 30 * 86400, now);
      const c5 = await D.candles(300, now - 14 * 86400, now);
      st.c1 = c1; st.c5 = c5; st.h1 = h1; st.clock = M.clockVol(h1); setErr('cbHist', null);
      runBacktest();
    } catch (e) { setErr('cbHist', e); D.status.coinbase = 'error'; }
  }
  function runBacktest() {
    if (!st.c5.length || !st.clock) return;
    const t0 = performance.now();
    st.bt = M.backtest(st.c5, st.clock);
    st.cal = M.calibrate(st.bt.points, S.volW, 'normal', S.nu);
    st.btMs = performance.now() - t0;
  }
  async function pollSpot() {
    try { const p = await D.spot(); st.spot = p; st.spotTs = Date.now() / 1000; st.samples.push({ t: st.spotTs, p }); const cut = st.spotTs - 3 * 3600; while (st.samples.length && st.samples[0].t < cut) st.samples.shift(); D.status.coinbase = 'live'; setErr('spot', null); }
    catch (e) { setErr('spot', e); D.status.coinbase = 'error'; }
  }
  async function pollC1() {
    try { const rows = await D.latestCandles(60); const m = new Map(st.c1.map(b => [b.t, b])); rows.forEach(b => m.set(b.t, b)); st.c1 = [...m.values()].sort((a, b) => a.t - b.t).slice(-1620); setErr('c1', null); }
    catch (e) { setErr('c1', e); }
  }
  async function pollKalshi() {
    try { st.hourly = await D.hourlyEvent(); setErr('kHourly', null); } catch (e) { st.hourly = null; setErr('kHourly', e); }
    try {
      const m = await D.m15Market();
      if (!st.m15 || st.m15.ticker !== m.ticker) { st.m15Session = []; st.m15Candles = []; }
      st.m15 = m; setErr('k15', null);
    } catch (e) { st.m15 = null; setErr('k15', e); }
    D.status.kalshi = D.status.kalshiMode === 'none' ? 'unavailable' : (st.hourly || st.m15 ? 'live' : 'error');
  }
  async function pollBrti() {
    try { st.brti = await D.brtiHistory(); D.status.brti = 'ok'; computeBasis(); setErr('brti', null); }
    catch (e) { st.brti = null; D.status.brti = 'unavailable'; setErr('brti', e); }
  }
  async function pollM15Candles() {
    if (!st.m15) return;
    try { st.m15Candles = await D.marketCandles('KXBTC15M', st.m15.ticker, st.m15.close - 900, Date.now() / 1000); } catch (e) { }
  }
  function computeBasis() { // BRTI 60s avg minus Coinbase 1-min OHLC4 for the same minute, median of last 8 marks
    if (!st.brti || !st.c1.length) { st.basis = null; return; }
    const diffs = [];
    for (const [ts, v] of st.brti) { const b = c1At(ts - 60); if (b) diffs.push({ ts, d: v - ohlc4(b) }); }
    diffs.sort((a, b) => b.ts - a.ts); const last = diffs.slice(0, 8).map(x => x.d).sort((a, b) => a - b);
    st.basis = last.length >= 3 ? { v: last[Math.floor(last.length / 2)], n: last.length, spread: last[last.length - 1] - last[0] } : null;
  }

  // ---------- core computation ----------
  function compute() {
    if (st.spot == null) return null;
    const realNow = Date.now() / 1000; const hourEnd = Math.floor(realNow / 3600) * 3600 + 3600; const H = hourEnd - 3600;
    let T = hourEnd - realNow;
    const wi = st.whatIf; if (wi && wi.min != null) T = Math.max(0, wi.min * 60);
    const now = hourEnd - T;
    const basis = S.useBasis && st.basis ? st.basis.v : 0;
    const Scb = st.spot + (wi ? wi.move : 0); const Sx = Scb + basis;
    const sReal = M.realizedSigmaMin(st.c1, S.volWin); const ch = U.nyHour(H);
    const sClock = st.clock ? st.clock[ch].sigmaMin : NaN;
    const k = S.useCal && st.cal && st.cal.ok ? st.cal.k : 1, a = S.useCal && st.cal && st.cal.ok ? st.cal.a : 1;
    const sig = k * M.blendSigma(sReal, sClock, S.volW);
    // trends
    const m = Math.min(55, Math.floor((now - H) / 300) * 5);
    const P30 = priceAt(realNow - 1800), mid = U.nyMidnight(realNow), Pmid = priceAt(mid);
    let tr = null, Pc = 0.5;
    if (st.bt && P30 != null && Pmid != null) { const s = M.states(Scb, P30, Pmid, ch); tr = M.liveTrends(st.bt, m, s, ch, realNow); tr.states = s; Pc = tr.Pc; }
    const pDir = 0.5 + a * (Pc - 0.5);
    // locked-in portion of the final 60-s window (proxy only)
    let lockedAvg = null, lockedN = 0;
    if (T < 60) { const w = st.samples.filter(x => x.t >= hourEnd - 60 && x.t <= realNow); lockedN = w.length; if (w.length) lockedAvg = U.mean(w.map(x => x.p)) + basis + (wi ? wi.move : 0); }
    const dist = isFinite(sig) ? M.dist({ S: Sx, Tsec: T, sigmaMin: sig, pDir, family: S.family, nu: S.nu, lockedAvg }) : null;
    // baselines
    let prev = null;
    if (st.brti && st.brti.get(H) != null) prev = { v: st.brti.get(H), src: 'BRTI 60-s avg (Kalshi settlement)', proxy: false };
    else { const b = c1At(H - 60); if (b) prev = { v: ohlc4(b) + basis, src: 'Coinbase 1-min average before the hour' + (basis ? ' + basis' : '') + ' (proxy, BRTI unavailable)', proxy: true }; }
    const live = { v: Sx, src: S.useBasis && st.basis ? 'Live Coinbase spot + basis (proxy)' : 'Live Coinbase spot (proxy)', proxy: true };
    // Kalshi
    const ev = st.hourly && Math.abs(st.hourly.strikeTs - hourEnd) < 2 ? st.hourly : null;
    const curve = ev ? M.marketCurve(ev.markets) : null;
    const pMktSpot = curve ? M.interp(curve, Sx) : null;
    const bi = M.blendInfo(pDir, pMktSpot, S);
    const rate = base => { if (!base || !dist) return null; const pm = dist.probAbove(base.v); const pk = curve ? M.interp(curve, base.v) : null; return { base, pModel: pm, pMkt: pk, pBlend: M.blend(pm, pk, bi.wMkt) }; };
    const ratings = { prev: rate(prev), live: rate(live) };
    // ladder + recommendation rows
    const center = Math.round(Sx / 100) * 100; const rows = [];
    const mk = new Map((ev ? ev.markets : []).map(x => [x.level, x]));
    const rowFor = L => { const pm = dist.probAbove(L); const mkt = mk.get(L) || null; const pk = D.marketProb(mkt); const pb = M.blend(pm, pk, bi.wMkt); return { level: L, pModel: pm, z: dist.zOf(L), mkt, pMkt: pk, pBlend: pb, pWin: S.edgeMode === 'model' ? pm : pb }; };
    if (dist) for (let L = center - S.ladderHalf; L <= center + S.ladderHalf; L += 100) rows.push(rowFor(L));
    const recRows = dist && ev ? ev.markets.filter(x => Math.abs(x.level - Sx) <= 2000).map(x => rowFor(x.level)) : [];
    const best = recRows.length ? M.bestSide(recRows, S) : null;
    return { now, realNow, hourEnd, H, T, Scb, Sx, basis, sReal, sClock, sig, k, a, m, ch, tr, Pc, pDir, dist, prev, live, ratings, ev, curve, pMktSpot, bi, rows, best, lockedAvg, lockedN, P30, Pmid };
  }

  function compute15() {
    if (st.spot == null) return null;
    const realNow = Date.now() / 1000; const w0 = Math.floor(realNow / 900) * 900, w1 = w0 + 900; const T = w1 - realNow;
    const basis = S.useBasis && st.basis ? st.basis.v : 0; const Sx = st.spot + basis;
    const mkt = st.m15 && Math.abs(st.m15.close - w1) < 2 ? st.m15 : null;
    let beat = null;
    if (mkt && mkt.floor) beat = { v: mkt.floor, src: 'Kalshi target = BRTI 60-s avg before window start', proxy: false };
    else if (st.brti && st.brti.get(w0) != null) beat = { v: st.brti.get(w0), src: 'BRTI 60-s avg (Kalshi settlement)', proxy: false };
    else { const b = c1At(w0 - 60); if (b) beat = { v: ohlc4(b) + basis, src: 'Coinbase 1-min average before window start (proxy)', proxy: true }; }
    const sReal = M.realizedSigmaMin(st.c1, S.m15VolWin); const ch = U.nyHour(realNow);
    const sClock = st.clock ? st.clock[ch].sigmaMin : NaN; const k = S.useCal && st.cal && st.cal.ok ? st.cal.k : 1;
    const sig = k * M.blendSigma(sReal, sClock, S.volW);
    let lockedAvg = null; if (T < 60) { const w = st.samples.filter(x => x.t >= w1 - 60); if (w.length) lockedAvg = U.mean(w.map(x => x.p)) + basis; }
    const dist = isFinite(sig) ? M.dist({ S: Sx, Tsec: T, sigmaMin: sig, pDir: 0.5, family: S.m15Family, nu: S.nu, lockedAvg }) : null;
    const pUp = dist && beat ? dist.probAbove(beat.v) : null;
    let side = null, implied = null;
    if (mkt && pUp != null) {
      const opts = [];
      if (mkt.yesAsk > 0 && mkt.yesAsk < 1) { const f = U.takerFeePerContract(mkt.yesAsk, S.contracts, 1); opts.push({ side: 'UP (Yes)', p: pUp, price: mkt.yesAsk, fee: f, edge: pUp - mkt.yesAsk - f, gross: pUp - mkt.yesAsk }); }
      if (mkt.noAsk > 0 && mkt.noAsk < 1) { const f = U.takerFeePerContract(mkt.noAsk, S.contracts, 1); opts.push({ side: 'DOWN (No)', p: 1 - pUp, price: mkt.noAsk, fee: f, edge: (1 - pUp) - mkt.noAsk - f, gross: (1 - pUp) - mkt.noAsk }); }
      opts.sort((a, b) => b.edge - a.edge); side = { best: opts[0] || null, all: opts };
      const pm = D.marketProb(mkt);
      if (pm != null && pm > 0.03 && pm < 0.97 && dist && beat.v > dist.c) { const x = Math.log((beat.v - dist.c) / dist.m); const zq = U.normInv(1 - pm); if (Math.abs(x) > 1e-5 && Math.abs(zq) > 0.02 && Math.sign(x) === Math.sign(zq)) { const s = x / zq; implied = s / Math.sqrt(dist.teffMin / 525600); } }
    }
    const touch = dist && beat ? Math.min(1, 2 * (1 - U.normCdf(Math.abs(Math.log(beat.v / Sx)) / (sig * Math.sqrt(Math.max(T, 1) / 60))))) : null;
    return { realNow, w0, w1, T, Sx, basis, beat, mkt, sReal, sClock, sig, dist, pUp, side, implied, realizedAnn: isFinite(sReal) ? sReal * Math.sqrt(525600) : null, touch };
  }

  // ---------- rendering ----------
  const stat = (l, v, cls) => `<div class="stat"><div class="l">${l}</div><div class="v ${cls || ''}">${v}</div></div>`;
  function renderHeader(c) {
    $('hdrSpot').textContent = U.usd(st.spot);
    $('hdrBrti').textContent = st.basis && st.spot ? U.usd(st.spot + st.basis.v) : 'n/a';
    if (c) { $('hdrCountdown').textContent = U.fmtCountdown(c.hourEnd - c.realNow); $('hdrHourLbl').textContent = `${U.fmtNyTime(c.hourEnd, { minute: undefined })} ET settles in`; }
    const chip = (name, s) => `<span class="chip ${s[0]}">${name}: ${s[1]}</span>`;
    const ks = D.status.kalshiMode === 'proxy' ? ['ok', 'live via same-origin proxy'] : D.status.kalshiMode === 'direct' ? ['ok', 'live'] : D.status.kalshiMode === 'none' ? ['bad', 'unavailable in browser'] : ['warn', 'checking'];
    $('chips').innerHTML = chip('Coinbase', D.status.coinbase === 'live' ? ['ok', 'live'] : D.status.coinbase === 'error' ? ['bad', 'error'] : ['warn', 'loading']) + chip('Kalshi', ks) +
      chip('BRTI history', st.brti ? ['ok', `${st.brti.size} settlements`] : ['bad', 'unavailable']) + chip('Live BRTI', ['bad', 'not public']);
    const wb = $('whatifBanner');
    if (st.whatIf) { wb.classList.remove('hidden'); wb.innerHTML = `WHAT-IF ACTIVE: BTC ${st.whatIf.move >= 0 ? '+' : '−'}$${Math.abs(st.whatIf.move).toLocaleString()}${st.whatIf.min != null ? `, ${st.whatIf.min} min left` : ''}. All hourly numbers below are hypothetical. <button id="wiResetB">Reset</button>`; $('wiResetB').onclick = resetWhatIf; }
    else wb.classList.add('hidden');
  }
  function kalshiUnavailableMsg() {
    if (D.status.kalshiMode === 'none') return 'Kalshi live prices are unavailable in this browser: the Kalshi API rejects requests that come from a web page (HTTP 403 on browser Origin). Serve this app with <code>node server.js</code> (locally or on a host like Render or Railway) so the same-origin <code>/kalshi</code> proxy can fetch Kalshi prices.';
    if (st.err.kHourly) return 'Kalshi hourly market unavailable: ' + U.esc(st.err.kHourly);
    return 'Kalshi hourly market for this hour not found.';
  }
  function recHtml(c) {
    const noise = S.noisePts / 100;
    let h = '<h3>Kalshi side to take <span class="small muted">(hourly KXBTCD)</span></h3>';
    if (!c || !c.dist) return h + '<div class="muted">Waiting for data…</div>';
    if (!c.ev) {
      const lean = c.ratings.live ? c.ratings.live.pModel : 0.5;
      return h + `<div class="side muted">No recommendation</div><div class="small">${kalshiUnavailableMsg()}</div><div class="warnbox">Without Kalshi ask prices there is no edge to measure, so no side is recommended. Model only: ${U.pct(lean)} chance the settlement finishes above the live price.</div>`;
    }
    const b = c.best;
    if (!b) return h + '<div class="side muted">No recommendation</div><div class="small">No Kalshi strikes with live asks near the price.</div>';
    const feeTxt = `Kalshi taker fee ${U.cents(b.fee)}/contract (0.07×P×(1−P), ${S.contracts} contracts)`;
    if (b.edge < noise) return h + `<div class="side muted">No trade</div><div>The best opportunity is <b>${b.side} "${U.esc(b.label)}"</b> at ${U.cents(b.price)}, with an edge after fees of only <b>${U.pts(b.edge)}</b>. That is inside the ${S.noisePts}-point noise band, so the gap between the model and Kalshi is not reliable.</div><div class="small muted">${feeTxt}. Probability used: ${S.edgeMode === 'blend' ? 'blended model + Kalshi' : 'model only'}.</div>`;
    return h + `<div class="side ${b.side === 'YES' ? 'green' : 'red'}">Buy ${b.side} · ${U.esc(b.label)}</div>
      <div class="kv"><span>Chance this side wins</span><b>${U.pct(b.pWin)}</b></div>
      <div class="kv"><span>Buy price (ask)</span><b>${U.cents(b.price)}</b></div>
      <div class="kv"><span>Edge before / after fees</span><b>${U.pts(b.edgeGross)} / ${U.pts(b.edge)}</b></div>
      <div class="small muted">${feeTxt}. Probability used: ${S.edgeMode === 'blend' ? 'blended model + Kalshi' : 'model only'}${c.bi.disagree ? '; trends disagree with Kalshi, so the blend leans toward the model' : ''}. Not financial advice.</div>`;
  }
  function renderPrice(c) {
    if (!c || !c.dist) return;
    const d = c.dist;
    $('pHourLabel').textContent = U.fmtNyTime(c.hourEnd);
    $('pMedian').textContent = U.usd(d.quantile(0.5));
    $('pIQR').textContent = `${U.usd(d.quantile(0.25), 0)} – ${U.usd(d.quantile(0.75), 0)}`;
    $('pP1090').textContent = `${U.usd(d.quantile(0.10), 0)} – ${U.usd(d.quantile(0.90), 0)}`;
    const km = c.curve ? M.impliedMedian(c.curve) : null;
    $('pKalshiMed').textContent = km ? U.usd(km, 0) : (c.ev ? 'n/a' : 'Kalshi unavailable');
    $('pCountdown').textContent = U.fmtCountdown(c.T);
    $('pNotes').innerHTML = `Model: ${S.family === 'student' ? `Student-t (ν=${S.nu})` : 'lognormal'}, drift from trends (${U.pct(c.pDir)} up), 1-sd ≈ ${U.usd(d.sigmaUsd, 0)}. Uses Coinbase as a proxy for BRTI${c.basis ? ` plus a ${U.usd(c.basis)} basis` : ''}.`;
    $('pStats').innerHTML = [
      stat('Live price (proxy)', U.usd(c.Scb)), stat('BRTI estimate', c.basis ? U.usd(c.Sx) : 'no basis'),
      stat('Prev-hour BRTI avg', c.prev ? U.usd(c.prev.v) + (c.prev.proxy ? ' <span class="tag proxy">proxy</span>' : '') : 'n/a'),
      stat('Change this hour', c.prev ? U.signed(c.Sx - c.prev.v) : '—', c.prev && c.Sx >= c.prev.v ? 'green' : 'red'),
      stat('Realized vol (per hr)', isFinite(c.sReal) ? U.pct(c.sReal * Math.sqrt(60), 2) : 'n/a'),
      stat(`Typical vol ${c.ch}:00 ET hour`, isFinite(c.sClock) ? U.pct(c.sClock * Math.sqrt(60), 2) : 'n/a'),
      stat('Calibration', st.cal && st.cal.ok ? `drift×${st.cal.a}, vol×${st.cal.k}` : 'not enough history'),
      stat('Basis BRTI − Coinbase', st.basis ? `${U.signed(st.basis.v)} (n=${st.basis.n})` : 'unavailable')].join('');
    // locked-in
    const secIn = Math.max(0, 60 - c.T); const inWin = c.T < 60;
    $('lockCard').innerHTML = `<h3>Final 60-second average</h3>
      <div class="kv"><span>Averaging window</span><b>${U.fmtNyTime(c.hourEnd - 60, { second: '2-digit' })} – ${U.fmtNyTime(c.hourEnd, { second: '2-digit' })} ET</b></div>
      <div class="kv"><span>${inWin ? 'Seconds locked in' : 'Window starts in'}</span><b>${inWin ? `${Math.floor(secIn)} / 60 (${U.pct(secIn / 60, 0)} of the average)` : U.fmtCountdown(c.T - 60)}</b></div>
      <div class="kv"><span>Locked-in BRTI value</span><b class="muted">cannot be measured</b></div>
      <div class="kv"><span>Proxy average of locked seconds</span><b>${inWin && c.lockedAvg ? U.usd(c.lockedAvg) + ` <span class="tag proxy">${c.lockedN} Coinbase samples</span>` : '—'}</b></div>
      <div class="small muted">Second-by-second BRTI is licensed by CF Benchmarks and not public, so the true locked-in amount is unknown. Inside the window the model fixes the locked share using Coinbase samples collected by this page (proxy).</div>`;
    $('recPrice').innerHTML = recHtml(c);
    drawPriceChart(c);
  }
  function drawPriceChart(c) {
    const r = S.range; let src, t0;
    const nowS = Date.now() / 1000;
    if (r === '1H' || r === '3H') { t0 = nowS - (r === '1H' ? 3600 : 3 * 3600); src = st.c1.filter(b => b.t >= t0); }
    else if (r === '1D') { t0 = nowS - 86400; src = st.c5.filter(b => b.t >= t0); }
    else { t0 = nowS - 30 * 86400; src = st.h1.filter(b => b.t >= t0); }
    const gran = r === '1D' ? 300 : r === '1M' ? 3600 : 60;
    const pts = src.map(b => [b.t + gran, b.close]); if (st.spot) pts.push([nowS, st.spot]);
    const series = [{ pts, color: C.COL.orange, width: 2, label: 'BTC', fill: 'rgba(247,147,26,0.07)' }]; const hl = [], bands = [];
    if (S.overlays.ema && pts.length > 20) { const e = U.ema(pts.map(p => p[1]), 20); series.push({ pts: pts.map((p, i) => [p[0], e[i]]), color: '#58a6ff', width: 1.3, label: 'EMA20' }); }
    if (S.overlays.reg && pts.length > 5) { const lr = U.linreg(pts.map(p => p[0]), pts.map(p => p[1])); series.push({ pts: [[pts[0][0], lr.a + lr.b * pts[0][0]], [pts[pts.length - 1][0], lr.a + lr.b * pts[pts.length - 1][0]]], color: '#d2a8ff', width: 1.3, dash: [6, 4], label: 'Trend', noTip: true }); }
    if (S.overlays.dayOpen && c && c.Pmid) hl.push({ y: c.Pmid, color: '#8b949e', label: `Today's open (ET midnight) ${U.usd(c.Pmid, 0)}`, fit: false });
    if (S.overlays.base && c && c.prev) hl.push({ y: c.prev.v, color: '#3fb950', label: c.prev.proxy ? 'Prev-hour avg (proxy)' : 'Prev-hour BRTI avg' });
    if (S.overlays.brti && st.brti) { const bp = [...st.brti].filter(([t]) => t >= t0).map(([t, v]) => [t, v]).sort((a, b) => a[0] - b[0]); series.push({ pts: bp, color: '#d2a8ff', dots: true, label: 'BRTI', r: 3 }); }
    let xmax = nowS;
    if (S.overlays.cone && c && c.dist && r !== '1M') {
      const cp = []; const steps = 20; const d0 = c.dist;
      for (let i = 0; i <= steps; i++) { const tt = c.T * i / steps; const di = M.dist({ S: c.Scb, Tsec: Math.max(60, tt), sigmaMin: c.sig, pDir: 0.5 + (c.pDir - 0.5), family: S.family, nu: S.nu }); cp.push([nowS + tt, di.quantile(0.1) - c.basis * 0 , di.quantile(0.9)]); }
      bands.push({ pts: cp, color: 'rgba(247,147,26,0.16)' }); xmax = c.hourEnd; hl.push({ y: d0.quantile(0.5), color: '#f7931a', label: 'Predicted settlement', fit: true });
    }
    const xfmt = (x, tip) => r === '1M' ? new Date(x * 1000).toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', ...(tip ? { hour: 'numeric' } : {}) }) : U.fmtNyTime(x);
    C.line($('priceChart'), { series, hlines: hl, bands, xmax, xfmt, yfmt: v => '$' + Math.round(v).toLocaleString(), empty: 'Loading Coinbase candles…' });
  }
  function renderUpDown(c) {
    document.querySelectorAll('#baseSel button').forEach(b => b.classList.toggle('active', b.dataset.base === S.baseline));
    if (!c) return;
    const R = c.ratings[S.baseline];
    if (!R) { $('udRating').textContent = '—'; $('udBaseLbl').textContent = 'Baseline unavailable'; }
    else {
      const p = R.pBlend; $('udRating').textContent = U.pct(p); $('udRating').className = 'big ' + (p >= 0.5 ? 'green' : 'red');
      $('udBaseLbl').innerHTML = `Baseline: <b>${U.usd(R.base.v)}</b> · ${U.esc(R.base.src)} ${R.base.proxy ? '<span class="tag proxy">proxy</span>' : '<span class="tag ok">BRTI</span>'}`;
      $('udParts').innerHTML = [stat('Model', U.pct(R.pModel)), stat('Kalshi-implied', R.pMkt != null ? U.pct(R.pMkt) : (c.ev ? 'n/a at this price' : 'unavailable')),
        stat('Blended (overall rating)', R.pMkt != null ? U.pct(R.pBlend) : U.pct(R.pModel) + ' <span class="small muted">model only</span>'),
        stat('Kalshi weight', R.pMkt != null ? `${U.pct(c.bi.wMkt, 0)}${c.bi.disagree ? ' (trends disagree)' : ''}` : '—'),
        stat('Trend combined (from live)', U.pct(c.Pc)), stat('After calibration', U.pct(c.pDir)),
        stat('Distance to baseline', `${U.signed(c.Sx - R.base.v)} · ${(-c.dist.zOf(R.base.v)).toFixed(2)}σ`), stat('Time left', U.fmtCountdown(c.T))].join('') +
        (S.useCal && st.cal && st.cal.ok && st.cal.a === 0 ? '<div class="warnbox" style="grid-column:1/-1">Calibration on the last 14 days found the trend tilt did not improve accuracy, so it is set to zero (drift×0): the rating currently comes from distance to the baseline, volatility and Kalshi. Turn off "Apply calibration" in Settings to see the raw trend tilt.</div>' : '');
    }
    $('udTrends').innerHTML = c.tr ? M.TRENDS.map(k => { const t = c.tr.trends[k]; return `<div class="card tcard"><div class="small muted">${M.TREND_NAMES[k]}</div><div class="p ${t.P >= 0.5 ? 'green' : 'red'}">${U.pct(t.P)}</div><div class="small">State: <b>${stateTxt(k, t.state)}</b></div><div class="small muted">Hit rate ${U.pct(t.accAll, 0)} · this hour ${isFinite(t.accHourRaw) ? U.pct(t.accHourRaw, 0) : '—'} (n=${t.nHour}) · weight ${U.pct(t.weight, 0)}</div></div>`; }).join('') : '<div class="card muted">Trend statistics load after Coinbase history…</div>';
    if (c.tr) C.bars($('udChart'), { bars: M.TRENDS.map(k => ({ x: { mom: 'Momentum', day: 'Today', comb: 'Combined', tod: 'Time of day' }[k], y: c.tr.trends[k].P, color: c.tr.trends[k].P >= 0.5 ? '#3fb950' : '#f85149' })).concat([{ x: 'Overall', y: c.pDir, color: '#f7931a' }]), ymin: 0.3, ymax: 0.7, yfmt: v => Math.round(v * 100) + '%', hlines: [{ y: 0.5 }], labelEvery: 1 });
    $('recUD').innerHTML = recHtml(c);
  }
  function stateTxt(k, s) { if (k === 'tod') return `${s}:00 ET hour`; return s === 'U' ? (k === 'comb' ? 'both up' : 'up') : s === 'D' ? (k === 'comb' ? 'both down' : 'down') : 'mixed'; }
  function renderLadder(c) {
    $('ladRange').textContent = `±$${S.ladderHalf.toLocaleString()}`; $('ladCompare').checked = S.compare;
    if (!c || !c.dist) return;
    const curL = Math.round(c.Sx / 100) * 100;
    C.bars($('ladderChart'), { bars: c.rows.map(r => ({ x: '$' + (r.level / 1000).toFixed(1) + 'k', y: r.pModel, color: r.level === curL ? '#ffb347' : '#f7931a', marker: S.compare ? r.pMkt : null, marker2: S.compare && r.pMkt != null ? r.pBlend : null })), ymin: 0, ymax: 1, yfmt: v => Math.round(v * 100) + '%' });
    const fee = p => U.takerFeePerContract(p, S.contracts, 1);
    $('ladderTable').innerHTML = `<tr><th>Level (ends at or above)</th><th>σ away</th><th>Model</th><th>Kalshi bid / ask</th><th>Kalshi mid</th><th>Blended</th><th>Edge YES</th><th>Edge NO</th></tr>` +
      c.rows.slice().reverse().map(r => { const m = r.mkt; const eY = m && m.yesAsk > 0 && m.yesAsk < 1 ? r.pWin - m.yesAsk - fee(m.yesAsk) : null; const eN = m && m.noAsk > 0 && m.noAsk < 1 ? (1 - r.pWin) - m.noAsk - fee(m.noAsk) : null;
        const ec = e => e == null ? '<td class="muted">—</td>' : `<td class="${e >= S.noisePts / 100 ? 'green' : e < 0 ? 'muted' : ''}">${U.pts(e)}</td>`;
        return `<tr class="${r.level === curL ? 'cur' : ''}"><td>$${r.level.toLocaleString()}</td><td>${r.z >= 0 ? '+' : ''}${r.z.toFixed(2)}σ</td><td><span class="bar" style="width:${Math.round(r.pModel * 50)}px"></span> ${U.pct(r.pModel)}</td><td>${m ? `${U.cents(m.yesBid)} / ${U.cents(m.yesAsk)}` : '<span class="muted">—</span>'}</td><td>${r.pMkt != null ? U.pct(r.pMkt) : '—'}</td><td>${r.pMkt != null ? U.pct(r.pBlend) : '—'}</td>${ec(eY)}${ec(eN)}</tr>`; }).join('');
    $('ladNote').innerHTML = (c.ev ? `Kalshi event ${U.esc(c.ev.ticker)} · ${U.esc(c.ev.title)}. Kalshi strikes are "above $X−0.01", i.e. at or above the labeled level.` : kalshiUnavailableMsg()) +
      ` σ away = standard deviations of the settlement distribution between the median and the level, given ${U.fmtCountdown(c.T)} left. Edges are after the Kalshi taker fee; edges under ${S.noisePts} pts are treated as noise.`;
    $('recLadder').innerHTML = recHtml(c);
  }
  function renderM15() {
    const q = compute15(); $('mFamily').value = S.m15Family; $('mVolWin').value = String(S.m15VolWin); $('mNu').value = S.nu;
    if (!q) return;
    $('mTime').textContent = U.fmtCountdown(q.T);
    $('mWindow').textContent = `${U.fmtNyTime(q.w0)} – ${U.fmtNyTime(q.w1)} ET window` + (q.mkt ? ` · ${q.mkt.ticker}` : '');
    const noise = S.noisePts / 100;
    if (!q.mkt) { $('mSide').innerHTML = '<span class="muted">No side</span>'; $('mSideWhy').innerHTML = D.status.kalshiMode === 'none' ? 'Kalshi 15-min prices are unavailable in this browser (Kalshi API returns 403 to web pages). Serve this app with <code>node server.js</code> so the same-origin <code>/kalshi</code> proxy is available.' : 'Kalshi 15-min market unavailable.'; }
    else if (q.side && q.side.best) { const b = q.side.best; if (b.edge < noise) { $('mSide').innerHTML = '<span class="muted">No edge</span>'; $('mSideWhy').innerHTML = `Best is ${b.side} at ${U.cents(b.price)}: ${U.pts(b.edge)} after fees, inside the ${S.noisePts}-pt noise band.`; } else { $('mSide').innerHTML = `<span class="${b.side.startsWith('UP') ? 'green' : 'red'}">${b.side}</span>`; $('mSideWhy').innerHTML = `Win chance ${U.pct(b.p)} vs buy ${U.cents(b.price)} · edge ${U.pts(b.gross)} before, <b>${U.pts(b.edge)}</b> after fees`; } }
    const up = q.pUp, mk = q.mkt;
    $('mVs').innerHTML = `<div class="stat"><div class="l">UP · model</div><div class="v green">${U.pct(up)}</div><div class="small muted">buy ${mk ? U.cents(mk.yesAsk) : '—'}</div></div><div class="stat"><div class="l">DOWN · model</div><div class="v red">${up != null ? U.pct(1 - up) : '—'}</div><div class="small muted">buy ${mk ? U.cents(mk.noAsk) : '—'}</div></div>`;
    const d = q.dist, beat = q.beat;
    const z = d && beat ? -d.zOf(beat.v) : null;
    $('mMetrics').innerHTML = [
      stat('Price to beat', beat ? U.usd(beat.v) + (beat.proxy ? ' <span class="tag proxy">proxy</span>' : ' <span class="tag ok">BRTI</span>') : 'n/a'),
      stat('Spot (Coinbase proxy' + (q.basis ? ' + basis' : '') + ')', U.usd(q.Sx)),
      stat('Distance $', beat ? U.signed(q.Sx - beat.v) : '—', beat && q.Sx >= beat.v ? 'green' : 'red'),
      stat('Distance %', beat ? U.signed((q.Sx / beat.v - 1) * 100, 3) + '%' : '—'),
      stat('Distance σ', z != null ? U.signed(z, 2) + 'σ' : '—'),
      stat('Realized vol (ann.)', q.realizedAnn ? U.pct(q.realizedAnn, 1) : 'n/a'),
      stat('Implied vol (ann.)', q.implied ? U.pct(q.implied, 1) : (mk ? 'not computable now' : 'Kalshi unavailable')),
      stat('Touch chance', q.touch != null ? U.pct(q.touch) : '—'),
      stat('Kalshi mid P(Up)', mk && D.marketProb(mk) != null ? U.pct(D.marketProb(mk)) : '—'),
      stat('Model P(Up)', U.pct(up)),
      stat('1-sd of settlement', d ? U.usd(d.sigmaUsd, 0) : '—'),
      stat('Fees (taker)', mk && mk.yesAsk ? `${U.cents(U.takerFeePerContract(mk.yesAsk, S.contracts, 1))} Up / ${U.cents(U.takerFeePerContract(mk.noAsk, S.contracts, 1))} Down` : '—')].join('');
    // model vs market history
    if (up != null) { const last = st.m15Session[st.m15Session.length - 1]; if (!last || q.realNow - last.t >= 3) st.m15Session.push({ t: q.realNow, model: up, mkt: mk ? D.marketProb(mk) : null, w1: q.w1 }); }
    const modelPts = [];
    if (beat && d) for (const b of st.c1) { const t = b.t + 60; if (t <= q.w0 || t > q.realNow) continue; const di = M.dist({ S: b.close + q.basis, Tsec: q.w1 - t, sigmaMin: q.sig, pDir: 0.5, family: S.m15Family, nu: S.nu }); modelPts.push([t, di.probAbove(beat.v)]); }
    st.m15Session.filter(x => x.w1 === q.w1).forEach(x => modelPts.push([x.t, x.model]));
    modelPts.sort((a, b) => a[0] - b[0]);
    const mktPts = st.m15Candles.filter(x => x.t > q.w0).map(x => [x.t, x.p]).concat(st.m15Session.filter(x => x.w1 === q.w1 && x.mkt != null).map(x => [x.t, x.mkt])).sort((a, b) => a[0] - b[0]);
    C.line($('mVsChart'), { series: [{ pts: modelPts, color: C.COL.orange, width: 2, label: 'Model' }, { pts: mktPts, color: '#58a6ff', width: 2, label: 'Kalshi' }], ymin: 0, ymax: 1, xmin: q.w0, xmax: q.w1, hlines: [{ y: 0.5 }], xfmt: x => U.fmtNyTime(x), yfmt: v => Math.round(v * 100) + '%', empty: 'Waiting for data…' });
    const t0 = q.realNow - 2 * 3600;
    const spotPts = st.c1.filter(b => b.t >= t0).map(b => [b.t + 60, b.close]).concat(st.samples.filter(x => x.t > (st.c1.length ? st.c1[st.c1.length - 1].t + 60 : 0)).map(x => [x.t, x.p]));
    const brPts = st.brti ? [...st.brti].filter(([t]) => t >= t0).map(([t, v]) => [t, v]).sort((a, b) => a[0] - b[0]) : [];
    C.line($('mFeedChart'), { series: [{ pts: spotPts, color: C.COL.orange, width: 1.6, label: 'Coinbase (proxy)' }, { pts: brPts, color: '#d2a8ff', dots: true, label: 'BRTI 60-s avg' }], hlines: beat ? [{ y: beat.v, color: '#8b949e', label: 'Price to beat' }] : [], xfmt: x => U.fmtNyTime(x), yfmt: v => '$' + Math.round(v).toLocaleString() });
    if (d && beat) {
      const lo = d.quantile(0.002), hi = d.quantile(0.998); const upP = [], dnP = [];
      for (let i = 0; i <= 160; i++) { const x = lo + (hi - lo) * i / 160; const y = d.pdf(x); (x >= beat.v ? upP : dnP).push([x, y]); }
      if (upP.length && dnP.length) { dnP.push([beat.v, d.pdf(beat.v)]); upP.unshift([beat.v, d.pdf(beat.v)]); }
      C.line($('mDistChart'), { series: [{ pts: dnP, color: '#f85149', fill: 'rgba(248,81,73,0.25)', label: 'Down' }, { pts: upP, color: '#3fb950', fill: 'rgba(63,185,80,0.25)', label: 'Up' }], ymin: 0, vlines: [{ x: beat.v, color: '#c9d1d9', label: 'beat' }, { x: q.Sx, color: '#f7931a', label: 'spot', labelDy: 16 }], xfmt: x => '$' + Math.round(x).toLocaleString(), yfmt: () => '', hover: false });
    }
    $('mNotes').innerHTML = `Settles on the CF Benchmarks BRTI 60-second average (not Chainlink). Price to beat comes from the Kalshi market's target, which is itself a BRTI average. The live price is Coinbase (proxy)${q.basis ? ` plus a ${U.usd(q.basis)} BRTI basis` : ''}. Volatility = blend of ${S.m15VolWin}-min realized and this clock hour's typical vol${st.cal && st.cal.ok && S.useCal ? `, × ${st.cal.k} calibration` : ''}. No trend drift on this page. Near the money, implied vol is very sensitive to the BRTI–Coinbase basis, so treat it as rough. Touch chance uses the reflection rule on the spot path (approximation).`;
  }
  function renderTrends(c) {
    if (!c || !c.tr) { $('trendCombined').innerHTML = '<div class="muted">Trend statistics load after Coinbase history (14 days of 5-minute candles)…</div>'; return; }
    const R = c.ratings;
    $('trendCombined').innerHTML = `<h3>Overall rating · chance the hour finishes higher</h3><div class="stats">
      ${stat('vs prev-hour BRTI avg', R.prev ? U.pct(R.prev.pBlend) + (R.prev.base.proxy ? ' <span class="tag proxy">proxy baseline</span>' : '') : 'n/a', R.prev && R.prev.pBlend >= 0.5 ? 'green' : 'red')}
      ${stat('vs live price', R.live ? U.pct(R.live.pBlend) : 'n/a', R.live && R.live.pBlend >= 0.5 ? 'green' : 'red')}
      ${stat('Weighted trend combination', U.pct(c.Pc))}${stat('Statistics at minute', `:${String(c.m).padStart(2, '0')} of the hour`)}</div>
      <div class="small muted" style="margin-top:8px">Each trend's probability is how often BTC finished the hour above its price at this minute of the hour, when the trend was in its current state (14 days of Coinbase 5-min candles, a proxy for BRTI). Trends are weighted by how accurate they have been at this clock hour (shrunk toward their overall accuracy), then the blend is calibrated.</div>`;
    $('trendCards').innerHTML = M.TRENDS.map(k => { const t = c.tr.trends[k]; return `<div class="card"><h3>${M.TREND_NAMES[k]}</h3><div class="stats">
      ${stat('Current state', stateTxt(k, t.state))}${stat('Chance of finishing higher', U.pct(t.P), t.P >= 0.5 ? 'green' : 'red')}
      ${stat('Sample (same state, same minute)', `${t.ups} up / ${t.n}`)}${stat('Hit rate, all hours', `${U.pct(t.accAll, 1)} (n=${t.nAll})`)}
      ${stat('Hit rate, this clock hour', isFinite(t.accHourRaw) ? `${U.pct(t.accHourRaw, 0)} (n=${t.nHour})` : 'n/a')}${stat('Hit rate, last 24 h', isFinite(t.recAcc) ? `${U.pct(t.recAcc, 0)} (n=${t.nRec})` : 'n/a')}
      ${stat('Weight in overall', U.pct(t.weight, 0))}${stat(k === 'mom' ? '30-min change' : k === 'day' ? 'Change since midnight ET' : k === 'tod' ? 'Typical move this hour' : 'Agreement', k === 'mom' ? U.signed(c.Scb - c.P30) : k === 'day' ? U.signed(c.Scb - c.Pmid) : k === 'tod' ? (st.clock ? U.usd(st.clock[c.ch].meanAbsUsd, 0) : '—') : (t.state === 'M' ? 'disagree' : 'agree'))}
      </div><div class="chart-wrap short"><canvas id="tc-${k}"></canvas></div></div>`; }).join('');
    M.TRENDS.forEach(k => { const t = c.tr.trends[k]; C.bars($('tc-' + k), { bars: [{ x: 'P(up)', y: t.P }, { x: 'Hit all', y: t.accAll }, { x: 'Hit hour', y: isFinite(t.accHourRaw) ? t.accHourRaw : null }, { x: 'Hit 24h', y: isFinite(t.recAcc) ? t.recAcc : null }, { x: 'Weight', y: t.weight, color: '#58a6ff' }], ymin: 0, ymax: 1, yfmt: v => Math.round(v * 100) + '%', hlines: [{ y: 0.5 }], labelEvery: 1 }); });
    if (st.clock) {
      C.bars($('todUp'), { bars: st.clock.map(b => ({ x: String(b.h), y: b.upFreq, color: b.h === c.ch ? '#ffb347' : (b.upFreq >= 0.5 ? '#3fb950' : '#f85149') })), ymin: 0.2, ymax: 0.8, yfmt: v => Math.round(v * 100) + '%', hlines: [{ y: 0.5 }] });
      C.bars($('todVol'), { bars: st.clock.map(b => ({ x: String(b.h), y: b.meanAbsUsd, color: b.h === c.ch ? '#ffb347' : '#f7931a' })), yfmt: v => '$' + Math.round(v) });
    }
  }
  // ---------- track record ----------
  function trackRows() {
    if (!st.bt || !st.cal) return [];
    const a = S.useCal && st.cal.ok ? st.cal.a : 1, k = S.useCal && st.cal.ok ? st.cal.k : 1;
    const byH = new Map(); for (const p of st.bt.points) { if (!byH.has(p.H)) byH.set(p.H, {}); byH.get(p.H)[p.m] = p; }
    const rows = [];
    for (const [H, ps] of byH) {
      const any = ps[30] || ps[15] || ps[45]; if (!any) continue;
      const bo = st.brti ? st.brti.get(H) : null, be = st.brti ? st.brti.get(H + 3600) : null; const useB = bo != null && be != null;
      const r = { H, open: useB ? bo : any.open, end: useB ? be : any.end, src: useB ? 'BRTI' : 'proxy', P: {} };
      r.up = r.end >= r.open;
      for (const m of [15, 30, 45]) { const p = ps[m]; if (!p) continue; const sh = useB ? bo - p.open : 0; const sig = k * M.blendSigma(p.sReal, p.sClock, S.volW); const d = M.dist({ S: p.S + sh, Tsec: (60 - m) * 60, sigmaMin: sig, pDir: 0.5 + a * (p.Pc - 0.5), family: 'normal' }); r.P[m] = d.probAbove(r.open); }
      rows.push(r);
    }
    return rows.sort((x, y) => y.H - x.H);
  }
  function renderTrack(c) {
    const rows = trackRows(); const cal = st.cal;
    if (!rows.length) { $('trSummary').innerHTML = '<div class="muted">Track record appears after Coinbase history loads…</div>'; return; }
    const score = (rs, m) => { const v = rs.filter(r => r.P[m] != null); if (!v.length) return null; let b = 0, h = 0; v.forEach(r => { b += (r.P[m] - (r.up ? 1 : 0)) ** 2; if ((r.P[m] >= 0.5) === r.up) h++; }); return { n: v.length, brier: b / v.length, acc: h / v.length }; };
    const br = rows.filter(r => r.src === 'BRTI');
    const cell = (s) => s ? `${U.pct(s.acc, 1)} hit · Brier ${s.brier.toFixed(3)} · n=${s.n}` : 'n/a';
    $('trSummary').innerHTML = `<h3>Track record of past hours (backtest replay)</h3><div class="stats">
      ${stat('At :15, all hours', cell(score(rows, 15)))}${stat('At :30, all hours', cell(score(rows, 30)))}${stat('At :45, all hours', cell(score(rows, 45)))}
      ${stat('At :30, BRTI-scored hours', cell(score(br, 30)))}${stat('Calibration fit', cal && cal.ok ? `drift×${cal.a}, vol×${cal.k} · log loss ${cal.ll.toFixed(3)} (raw ${cal.raw.toFixed(3)}) · n=${cal.n}` : 'not enough data')}
      ${stat('Coin-flip Brier for reference', '0.250')}</div>
      <div class="small muted" style="margin-top:8px">Question scored: does the hour settle at or above the previous hour's settlement? Each prediction uses trend statistics from earlier hours only (walk-forward). The drift and volatility calibration factors were fitted on this same window, and clock-hour volatility uses the full 30 days, so this is an in-sample replay, not live results. Inputs are Coinbase candles (proxy). Outcomes use real BRTI 60-s averages from Kalshi settlements where available (${br.length} hours), otherwise Coinbase (proxy).</div>`;
    if (cal && cal.bins) {
      const bins = cal.bins.filter(b => b.n >= 5);
      C.line($('relChart'), { series: [{ pts: [[0, 0], [1, 1]], color: '#8b949e', dash: [4, 4], label: 'Perfect', noTip: true }, { pts: bins.map(b => [b.pred, b.obs]), color: C.COL.orange, width: 2, label: 'Actual' }, { pts: bins.map(b => [b.pred, b.obs]), color: C.COL.orange, dots: true, noTip: true }], xmin: 0, xmax: 1, ymin: 0, ymax: 1, xfmt: x => Math.round(x * 100) + '%', yfmt: v => Math.round(v * 100) + '%' });
      $('relNote').textContent = `Predicted chance (x) vs how often it happened (y), all minute offsets, ${cal.n} hour-minute points (Coinbase proxy outcomes). Brier ${cal.brier.toFixed(3)}, directional hit rate ${U.pct(cal.acc, 1)}.`;
    }
    $('trTable').innerHTML = `<tr><th>Hour ending (ET)</th><th>Prev settle</th><th>Settle</th><th>Source</th><th>P(up) at :15</th><th>at :30</th><th>at :45</th><th>Result</th></tr>` +
      rows.slice(0, 48).map(r => { const pc = m => r.P[m] == null ? '<td class="muted">—</td>' : `<td class="${(r.P[m] >= 0.5) === r.up ? 'green' : 'red'}">${U.pct(r.P[m], 0)}</td>`; return `<tr><td>${U.fmtHourLabel(r.H + 3600)}</td><td>${U.usd(r.open, 0)}</td><td>${U.usd(r.end, 0)}</td><td>${r.src === 'BRTI' ? '<span class="tag ok">BRTI</span>' : '<span class="tag proxy">proxy</span>'}</td>${pc(15)}${pc(30)}${pc(45)}<td class="${r.up ? 'green' : 'red'}">${r.up ? 'UP' : 'DOWN'}</td></tr>`; }).join('');
    // replay selector
    const sel = $('replaySel'); const want = rows.slice(0, 168).map(r => String(r.H));
    if (sel.options.length !== want.length || sel.options[0]?.value !== want[0]) { const keep = sel.value; sel.innerHTML = rows.slice(0, 168).map(r => `<option value="${r.H}">${U.fmtHourLabel(r.H)} – ${U.fmtNyTime(r.H + 3600)} ET (${r.src})</option>`).join(''); if (want.includes(keep)) sel.value = keep; }
    renderReplay(rows);
    renderLiveLog();
  }
  function renderReplay(rows) {
    const H = +$('replaySel').value; const r = rows.find(x => x.H === H); if (!r) return;
    const path = st.c5.filter(b => b.t >= H - 300 && b.t < H + 3600).map(b => [b.t + 300, b.close]);
    const a = S.useCal && st.cal.ok ? st.cal.a : 1, k = S.useCal && st.cal.ok ? st.cal.k : 1;
    const pts = st.bt.points.filter(p => p.H === H).sort((x, y) => x.m - y.m);
    const sh = r.src === 'BRTI' ? r.open - (pts[0] ? pts[0].open : r.open) : 0;
    const probs = pts.map(p => { const d = M.dist({ S: p.S + sh, Tsec: (60 - p.m) * 60, sigmaMin: k * M.blendSigma(p.sReal, p.sClock, S.volW), pDir: 0.5 + a * (p.Pc - 0.5), family: 'normal' }); return [p.t, d.probAbove(r.open)]; });
    C.line($('replayChart'), { series: [{ pts: path.map(x => [x[0], x[1] + sh]), color: C.COL.orange, width: 2, label: 'BTC (proxy' + (sh ? ', BRTI-shifted' : '') + ')' }], hlines: [{ y: r.open, color: '#3fb950', label: 'Prev settle' }, { y: r.end, color: '#d2a8ff', label: 'Settle' }], xfmt: x => U.fmtNyTime(x), yfmt: v => '$' + Math.round(v).toLocaleString() });
    C.line($('replayProb'), { series: [{ pts: probs, color: '#58a6ff', width: 2, label: 'P(up)' }], ymin: 0, ymax: 1, xmin: H, xmax: H + 3600, hlines: [{ y: 0.5 }], xfmt: x => U.fmtNyTime(x), yfmt: v => Math.round(v * 100) + '%' });
    const right = probs.filter(p => (p[1] >= 0.5) === r.up).length;
    $('replayInfo').innerHTML = `Settled <b class="${r.up ? 'green' : 'red'}">${r.up ? 'UP' : 'DOWN'}</b> (${U.usd(r.open)} → ${U.usd(r.end)}, ${r.src === 'BRTI' ? 'BRTI from Kalshi' : 'Coinbase proxy'}). The model leaned the right way at ${right} of ${probs.length} five-minute checkpoints.`;
  }
  // live log: record predictions at :15/:30/:45/:55, score when the BRTI settlement appears
  function logLive(c) {
    if (!c || !c.ratings.prev || st.whatIf) return;
    const mi = Math.floor((c.realNow - c.H) / 60); if (![15, 30, 45, 55].includes(mi)) return;
    const log = JSON.parse(localStorage.getItem('kbtc.log') || '[]'); const key = c.H + ':' + mi;
    if (log.some(x => x.key === key)) return;
    log.push({ key, H: c.H, mi, p: c.ratings.prev.pBlend, base: c.ratings.prev.base.v, baseProxy: c.ratings.prev.base.proxy, kalshi: c.ratings.prev.pMkt != null });
    localStorage.setItem('kbtc.log', JSON.stringify(log.slice(-800)));
  }
  function renderLiveLog() {
    const log = JSON.parse(localStorage.getItem('kbtc.log') || '[]').slice().reverse().slice(0, 60);
    if (!log.length) { $('liveLog').innerHTML = '<tr><td class="muted">Nothing recorded yet. Keep this page open; it records the overall rating at :15, :30, :45 and :55 of each hour and scores it when the BRTI settlement is published by Kalshi.</td></tr>'; return; }
    $('liveLog').innerHTML = '<tr><th>Hour ending (ET)</th><th>At</th><th>Baseline</th><th>P(higher)</th><th>Settle (BRTI)</th><th>Result</th></tr>' + log.map(x => {
      const end = st.brti ? st.brti.get(x.H + 3600) : null; const res = end == null ? '<td class="muted">pending</td>' : `<td class="${(x.p >= 0.5) === (end >= x.base) ? 'green' : 'red'}">${end >= x.base ? 'UP' : 'DOWN'} · ${(x.p >= 0.5) === (end >= x.base) ? 'hit' : 'miss'}</td>`;
      return `<tr><td>${U.fmtHourLabel(x.H + 3600)}</td><td>:${x.mi}</td><td>${U.usd(x.base)}${x.baseProxy ? ' <span class="tag proxy">proxy</span>' : ''}</td><td>${U.pct(x.p)}${x.kalshi ? '' : ' <span class="small muted">model only</span>'}</td><td>${end != null ? U.usd(end) : '—'}</td>${res}</tr>`; }).join('');
  }
  // ---------- alerts ----------
  const alerts = () => JSON.parse(localStorage.getItem('kbtc.alerts') || '[]');
  const saveAlerts = a => localStorage.setItem('kbtc.alerts', JSON.stringify(a));
  function alertText(a) { return a.type === 'ratingAbove' ? `Overall rating ≥ ${a.value}%` : a.type === 'ratingBelow' ? `Overall rating ≤ ${a.value}%` : a.type === 'levelAbove' ? `P(≥ $${(+a.level).toLocaleString()}) ≥ ${a.value}%` : a.type === 'edge' ? `Kalshi edge after fees ≥ ${a.value} pts` : `Recommended side = ${a.side}`; }
  function renderAlerts() { const a = alerts(); $('alList').innerHTML = a.length ? a.map((x, i) => `<div class="alrow"><span>${alertText(x)}</span><button data-del="${i}">Remove</button></div>`).join('') : '<div class="small muted">No alerts yet.</div>'; $('alList').querySelectorAll('[data-del]').forEach(b => b.onclick = () => { const l = alerts(); l.splice(+b.dataset.del, 1); saveAlerts(l); renderAlerts(); }); }
  function checkAlerts(c) {
    if (!c || !c.dist || st.whatIf) return; const fired = JSON.parse(sessionStorage.getItem('kbtc.fired') || '{}');
    const R = c.ratings[S.baseline]; const rating = R ? R.pBlend : null; const noise = S.noisePts / 100;
    alerts().forEach((a, i) => {
      let hit = false, msg = '';
      if (a.type === 'ratingAbove' && rating != null && rating * 100 >= a.value) { hit = true; msg = `Overall rating ${U.pct(rating)} ≥ ${a.value}%`; }
      if (a.type === 'ratingBelow' && rating != null && rating * 100 <= a.value) { hit = true; msg = `Overall rating ${U.pct(rating)} ≤ ${a.value}%`; }
      if (a.type === 'levelAbove') { const p = c.dist.probAbove(+a.level); if (p * 100 >= a.value) { hit = true; msg = `P(≥ $${(+a.level).toLocaleString()}) = ${U.pct(p)}`; } }
      if (a.type === 'edge' && c.best && c.best.edge * 100 >= a.value) { hit = true; msg = `${c.best.side} ${c.best.label}: edge ${U.pts(c.best.edge)} after fees`; }
      if (a.type === 'side' && c.best && c.best.edge >= noise && c.best.side === a.side) { hit = true; msg = `Recommended: ${c.best.side} ${c.best.label} (${U.pct(c.best.pWin)} to win)`; }
      const key = i + ':' + alertText(a) + ':' + c.H;
      if (hit && !fired[key]) { fired[key] = 1; toast('🔔 ' + U.esc(msg)); if (window.Notification && Notification.permission === 'granted') new Notification('KalshiBTC', { body: msg }); }
    });
    sessionStorage.setItem('kbtc.fired', JSON.stringify(fired));
  }
  // ---------- what-if ----------
  function resetWhatIf() { st.whatIf = null; $('wiMove').value = 0; $('wiSlider').value = 0; $('wiMin').value = ''; tick(); }
  function renderWhatIf(c) {
    if (!c || !c.dist) return;
    if (!st.whatIf) { $('wiOut').innerHTML = '<div class="small muted">Set a move and press Apply. Every hourly page then recomputes as if BTC had moved by that amount right now (optionally with a different time left).</div>'; return; }
    const R = c.ratings;
    $('wiOut').innerHTML = `<div class="stats">${stat('Hypothetical price', U.usd(c.Sx))}${stat('Predicted settlement', U.usd(c.dist.quantile(0.5)))}${stat('P(higher) vs prev-hour', R.prev ? U.pct(R.prev.pModel) : '—')}${stat('P(higher) vs live (moved) price', R.live ? U.pct(R.live.pModel) : '—')}</div>
      <table class="tbl" style="margin-top:10px"><tr><th>Level</th><th>P(≥ level), what-if</th></tr>${c.rows.slice().reverse().map(r => `<tr><td>$${r.level.toLocaleString()}</td><td>${U.pct(r.pModel)}</td></tr>`).join('')}</table>
      <div class="small muted">What-if numbers are model-only: Kalshi prices are not moved with the hypothetical.</div>`;
  }

  // ---------- Endings: 15-min / hourly settlement endings, table + trendline chart ----------
  function chgFmt(pct) {
    if (pct == null || !isFinite(pct)) return { cls: '', txt: '—' };
    const s = pct.toFixed(2);
    if (s === '0.00' || s === '-0.00') return { cls: 'chg-flat', txt: '0.00%' };
    return pct > 0 ? { cls: 'chg-up', txt: '+' + s + '%' } : { cls: 'chg-down', txt: s + '%' };
  }
  const END_HIST = { m15: [3, 6, 12, 24], h1: [12, 24, 48, 96] }; // history choices in hours; defaults 6h (15 min) and 24h (hourly)
  const END_HIST_DEFAULT = { m15: 6, h1: 24 };
  const endIv = () => S.endInterval === 'h1' ? 'h1' : 'm15';
  const endStep = () => endIv() === 'h1' ? 3600 : 900;
  const endHist = () => { const iv = endIv(); const v = +((S.endHist || {})[iv]); return END_HIST[iv].includes(v) ? v : END_HIST_DEFAULT[iv]; };
  const END_TABLE_ROWS = { m15: 96, h1: 96 }; // 15-min mode: 96 x 15 min = 24 h; hourly mode: 96 x 1 h = 96 h

  // Older 1-minute candles (beyond the 26 h held in st.c1) are loaded lazily for the 96 h hourly table / long graphs.
  // They are real 1-minute bars, so hourly endings use exactly the same OHLC4 rule as the 15-minute endings (no approximation).
  async function ensureLong(hours) {
    hours = Math.max(hours || 100, st.longWant || 100); st.longWant = hours;
    if (st.longBusy) return;
    const now = Math.floor(Date.now() / 1000), needFrom = now - hours * 3600, toEdge = now - 20 * 3600;
    const needBack = st.longFrom == null || needFrom < st.longFrom - 120;
    const staleFwd = st.longTo != null && toEdge - st.longTo > 3600;
    if (!needBack && !staleFwd) return;
    if (st.longRetry && now < st.longRetry) return;
    st.longBusy = true;
    try {
      const have = st.cLong || new Map();
      if (needBack) {
        const rows = await D.candles(60, needFrom, st.longFrom != null ? st.longFrom : toEdge);
        for (const b of rows) have.set(b.t, b);
        if (st.longTo == null) st.longTo = toEdge;
        st.longFrom = needFrom;
      }
      if (staleFwd) {
        const rows = await D.candles(60, st.longTo, toEdge);
        for (const b of rows) have.set(b.t, b);
        st.longTo = toEdge;
      }
      for (const k of have.keys()) if (k < now - 135 * 3600) have.delete(k);
      st.cLong = have; st.longErr = null;
    } catch (e) { st.longErr = e.message; st.longRetry = now + 300; }
    st.longBusy = false; tick();
  }
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  async function loadLongFor(hours) { // resolves true once >= `hours` of 1-minute history are cached
    for (let i = 0; i < 400; i++) {
      await ensureLong(hours);
      if (!st.longBusy && st.longFrom != null && st.longFrom <= Date.now() / 1000 - hours * 3600 + 300) return true;
      if (st.longErr) return false;
      await sleep(400);
    }
    return false;
  }
  // Merged 1-minute bar map (long history + live window); rebuilt only when the data changes.
  function endBars() {
    const key = (st.cLong ? st.cLong.size : 0) + ':' + st.c1.length + ':' + (st.c1.length ? st.c1[st.c1.length - 1].t : 0);
    if (st._endKey === key) return st._endMap;
    const m = new Map(st.cLong || []);
    for (const b of st.c1) m.set(b.t, b);
    st._endKey = key; st._endMap = m; return m;
  }
  function endRows() {
    const step = endStep(), n = END_TABLE_ROWS[endIv()];
    if (step === 3600) ensureLong();
    const bars = endBars();
    const now = Date.now() / 1000;
    const last = Math.floor(now / step) * step; // last completed mark
    const marks = [];
    for (let i = 0; i <= n; i++) marks.push(last - i * step); // n+1 marks so the oldest of n has a previous
    const prices = marks.map(t => D.settlementProxy(bars, t));
    const rows = [];
    const livePx = st.spot != null ? st.spot : null;
    if (livePx != null && prices[0] != null) rows.push({ live: true, end: last + step, endPx: livePx, prevPx: prices[0], pct: (livePx - prices[0]) / prices[0] * 100 });
    for (let i = 0; i < n; i++) {
      const endPx = prices[i], prevPx = prices[i + 1];
      const pct = (endPx != null && prevPx != null && prevPx !== 0) ? (endPx - prevPx) / prevPx * 100 : null;
      rows.push({ live: false, end: marks[i], endPx, prevPx, pct });
    }
    return rows;
  }

  const POLY_STYLE = {
    3: { color: '#d2a8ff', name: '3rd' },
    4: { color: '#f85149', name: '4th' },
    5: { color: '#e3b341', name: '5th' },
    6: { color: '#39d3c0', name: '6th' }
  };
  function endPricePts(hours) {
    const nowS = Date.now() / 1000, t0 = nowS - hours * 3600;
    const pts = [];
    for (const b of endBars().values()) if (b.t + 60 >= t0) pts.push([b.t + 60, b.close]);
    pts.sort((a, b) => a[0] - b[0]);
    if (st.spot != null) pts.push([nowS, st.spot]);
    return pts.filter(p => p[0] >= t0);
  }
  function dollarTicks(ymin, ymax, plotH) {
    const ygrid = [];
    for (let v = ymin; v <= ymax + 1e-9; v += 100) ygrid.push(v);
    let step = 100;
    const nAt = s => (ymax - ymin) / s + 1;
    while (plotH / nAt(step) < 12 && step < 10000) {
      step = step === 100 ? 200 : step === 200 ? 500 : step === 500 ? 1000 : step * 2;
    }
    const ylabels = ygrid.filter(v => Math.round(v) % step === 0);
    return { ygrid, ylabels, step };
  }
  // ---------- forecasts ----------
  const F = KB.F;
  const endLook = iv => { const v = +((S.trendLook || {})[iv]); return v > 0 ? v : F.DEF.look[iv]; };
  const endDamp = () => (S.trendDamp != null && isFinite(+S.trendDamp)) ? +S.trendDamp : F.DEF.damp;
  const endVolScale = () => (+S.volScale > 0 ? +S.volScale : 1);
  const fmtLook = m => m >= 120 ? (m / 60) + ' h' : m + ' min';
  function endBarSeries(hours) { // 1-minute closes only (x = bar start + 60), ascending
    const t0 = Date.now() / 1000 - hours * 3600, arr = [];
    for (const b of endBars().values()) if (b.t + 60 >= t0) arr.push([b.t + 60, b.close]);
    arr.sort((a, b) => a[0] - b[0]); return arr;
  }
  // Forecast of the price at closeTs from `id` (spot|trend|p3..p6), using only data available now.
  function endForecast(iv, id, closeTs, histHours) {
    const nowS = Date.now() / 1000, hist = histHours || F.DEF.hist[iv];
    const bars = endBarSeries(Math.max(hist, F.DEF.volWin[iv] / 60 + 0.2));
    const spot = st.spot != null ? st.spot : (bars.length ? bars[bars.length - 1][1] : null);
    if (spot == null || bars.length < 20) return { v: null, sigma: NaN, spot };
    const bx = bars.map(p => p[0]), by = bars.map(p => p[1]);
    const sigma = F.sigmaMin(bx, by, F.DEF.volWin[iv]) * endVolScale();
    const xs = bx.slice(), ys = by.slice(); if (st.spot != null) { xs.push(nowS); ys.push(st.spot); }
    const v = F.center(id, { xs, ys, tf: nowS, close: closeTs, spot, look: endLook(iv), damp: endDamp(), hist, sigmaMin: sigma });
    return { v, sigma, spot };
  }
  const END_LINE_STYLE = { spot: { color: '#8b949e', name: 'Spot (no change)' }, trend: { color: '#58a6ff', name: 'Price + small trend' } };

  function renderEndChart() {
    const canvas = $('endChart'); if (!canvas) return;
    const wrap = canvas.parentElement;
    const iv = endIv(), hours = endHist(), step = endStep();
    if (iv === 'h1' && hours > 25) ensureLong();
    const nowS = Date.now() / 1000, t0 = nowS - hours * 3600;
    const close = Math.floor(nowS / step) * step + step; // close of the current contract interval
    const pts = endPricePts(hours);
    $('endChartTitle').innerHTML = `${iv === 'h1' ? 'Hourly' : '15-minute'} view · last ${hours} h + projection to ${U.fmtNyTime(close)} ET close <span class="tag proxy">Coinbase · BRTI proxy</span>`;
    if (pts.length < 10) {
      C.line(canvas, { series: [], empty: 'Waiting for Coinbase prices…' });
      $('endLegend').innerHTML = ''; $('endChartNote').textContent = '';
      return;
    }
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const lo = Math.min(...ys), hi = Math.max(...ys), R = Math.max(hi - lo, 100);
    const spotNow = st.spot != null ? st.spot : ys[ys.length - 1];

    const orders = (S.endPoly || []).map(Number).filter(n => n >= 3 && n <= 6).sort((a, b) => a - b);
    const fits = [];
    for (const deg of orders) {
      const fit = U.polyfit(xs, ys, deg); const stl = POLY_STYLE[deg];
      if (!fit || !stl) continue;
      const r2 = U.r2(ys, xs.map(x => U.polyval(fit, x)));
      fits.push({ deg, fit, stl, r2, closeVal: U.polyval(fit, close) });
    }
    let ylo = lo, yhi = hi;
    const inBand = v => v >= lo - 0.6 * R && v <= hi + 0.6 * R;
    for (const f of fits) {
      const proj = []; const nP = 40;
      for (let i = 0; i <= nP; i++) { const x = nowS + (close - nowS) * i / nP; proj.push([x, U.polyval(f.fit, x)]); }
      f.proj = proj.filter(p => inBand(p[1]));
      for (const p of f.proj) { ylo = Math.min(ylo, p[1]); yhi = Math.max(yhi, p[1]); }
      f.hist = []; const nH = Math.min(300, pts.length);
      for (let i = 0; i <= nH; i++) { const x = t0 + (nowS - t0) * i / nH; f.hist.push([x, U.polyval(f.fit, x)]); }
    }
    // spot / trend forecast lines and probability bands (centred on the trend forecast)
    const trend = endForecast(iv, 'trend', close, hours);
    const lines = S.endLines || {};
    const simple = [];
    if (lines.spot) simple.push({ id: 'spot', v: spotNow });
    if (lines.trend && trend.v != null) simple.push({ id: 'trend', v: trend.v });
    for (const l of simple) { ylo = Math.min(ylo, l.v); yhi = Math.max(yhi, l.v); }
    let bands = [], bandTxt = '';
    if (S.endBands !== false && trend.v != null && isFinite(trend.sigma)) {
      const bb = F.bands(spotNow, trend.v, nowS, close, trend.sigma, 30);
      bands = [{ pts: bb.b80, color: 'rgba(88,166,255,0.10)' }, { pts: bb.b50, color: 'rgba(88,166,255,0.20)' }];
      for (const p of bb.b80) { ylo = Math.min(ylo, p[1]); yhi = Math.max(yhi, p[2]); }
      const e80 = bb.b80[bb.b80.length - 1], e50 = bb.b50[bb.b50.length - 1];
      bandTxt = `<span class="sw" style="background:rgba(88,166,255,0.45)"></span> Bands at close: 50% ${U.usd(e50[1], 0)}–${U.usd(e50[2], 0)} · 80% ${U.usd(e80[1], 0)}–${U.usd(e80[2], 0)} <span class="muted">(σ ${(trend.sigma * 100).toFixed(3)}%/√min, ${F.DEF.volWin[iv]}-min realized vol × ${endVolScale()})</span>`;
    }
    const padY = Math.max(50, (yhi - ylo) * 0.04);
    let ymin = Math.floor((ylo - padY) / 100) * 100, ymax = Math.ceil((yhi + padY) / 100) * 100;
    if (ymin === ymax) { ymin -= 100; ymax += 100; }
    const nLines = (ymax - ymin) / 100 + 1; // inclusive $100 gridlines
    const padTB = 34;
    const height = Math.min(720, Math.max(400, Math.ceil(nLines * 16 + padTB)));
    if (wrap && Math.abs((parseInt(wrap.style.height, 10) || 0) - height) > 1) wrap.style.height = height + 'px';
    const plotH = (wrap ? (parseInt(wrap.style.height, 10) || height) : height) - padTB;
    const { ygrid, ylabels } = dollarTicks(ymin, ymax, plotH);

    const span = close - t0;
    const hoursT = [];
    for (let t = Math.ceil(t0 / 3600) * 3600; t <= close + 1e-6; t += 3600) hoursT.push(t);
    const withDay = span > 30 * 3600;
    const plotW = (canvas.clientWidth || 800) - 28 - 84;
    const need = withDay ? 64 : 44;
    let k = 1; for (const c of [1, 2, 3, 4, 6, 12, 24]) { k = c; if (plotW / (span / 3600 / c) >= need) break; }
    const xlabels = hoursT.filter(t => U.nyHour(t) % k === 0);
    const fmtHour = t => new Date(t * 1000).toLocaleString('en-US', Object.assign({ timeZone: 'America/New_York', hour: 'numeric' }, withDay ? { weekday: 'short' } : {})).replace(',', '');

    const series = [{ pts, color: C.COL.orange, width: 1.5, label: 'Coinbase 1-min', fill: 'rgba(247,147,26,0.07)' }];
    const legend = ['<span class="sw" style="background:#f7931a"></span> Coinbase 1-min close'];
    const plabels = [];
    for (const l of simple) {
      const stl = END_LINE_STYLE[l.id];
      series.push({ pts: [[nowS, spotNow], [close, l.v]], color: stl.color, width: 2, dash: [5, 4], label: stl.name, noTip: true });
      plabels.push({ x: close, y: l.v, text: U.usd(l.v, 0), color: stl.color });
      const chg = (l.v - spotNow) / spotNow * 100;
      legend.push(`<span class="sw" style="background:${stl.color}"></span> ${stl.name} · <b>${U.usd(l.v, 0)}</b> at close <span class="muted">(${chg >= 0 ? '+' : ''}${chg.toFixed(2)}% vs spot${l.id === 'trend' ? `, ${fmtLook(endLook(iv))} lookback, strength ${endDamp()}` : ''})</span>`);
    }
    for (const f of fits) {
      series.push({ pts: f.hist, color: f.stl.color, width: 1.7, label: `${f.stl.name} fit`, noTip: false });
      if (f.proj.length > 1) series.push({ pts: f.proj, color: f.stl.color, width: 2, dash: [5, 4], label: `${f.stl.name} proj`, noTip: true });
      plabels.push({ x: close, y: f.closeVal, text: U.usd(f.closeVal, 0), color: f.stl.color });
      const off = inBand(f.closeVal) ? '' : ' <span class="muted">(off-scale)</span>';
      legend.push(`<span class="sw" style="background:${f.stl.color}"></span> ${f.stl.name} · R² ${f.r2.toFixed(3)} · <b>${U.usd(f.closeVal, 0)}</b> at close${off}`);
    }
    if (bandTxt) legend.push(bandTxt);
    legend.push('<span class="muted">solid = fit over history, dashed = projection to close</span>');
    C.line(canvas, {
      series, bands, xmin: t0, xmax: close, ymin, ymax,
      ygrid, ylabels,
      xticks: hoursT, xgrid: hoursT, xlabels,
      vlines: [{ x: close, color: '#8b949e', dash: [2, 3], label: `Close ${U.fmtNyTime(close)} ET`, align: 'right' }, { x: nowS, color: 'rgba(247,147,26,0.45)', dash: [2, 4] }],
      plabels,
      yfmt: v => U.usd(v, 0),
      xfmt: (t, hover) => hover ? U.fmtNyDateTime(t) : fmtHour(t),
      pad: { l: 28, r: 84, t: 10, b: 24 }
    });
    $('endLegend').innerHTML = legend.map(x => `<span style="white-space:nowrap">${x}</span>`).join('');
    $('endChartNote').textContent = `Actuals are Coinbase BTC-USD 1-minute closes plus the live spot (a proxy for BRTI). Polynomials are least-squares fits over the displayed ${hours}-hour history, extrapolated to the ${iv === 'h1' ? 'end of the current hour' : 'end of the current 15-minute block'} (${U.fmtNyTime(close)} ET); the dotted orange line is now. Higher orders extrapolate wildly — see the backtest below. “Price + small trend” = spot plus ${endDamp()}× an exponentially weighted ${fmtLook(endLook(iv))} slope, capped at 1σ. Bands: lognormal from realized 1-minute volatility scaled to the time left, with the 60-second BRTI averaging shrinking the variance at the close (the horizon is cut by 40 s). Times are America/New_York; y-axis ticks sit on whole $100 levels (thinned when the range is wide).`;
  }

  // Strip: Spot / 15min / Hour using the selected method (default Price + small trend), independent of the interval dropdown.
  function endProjection(step) {
    const iv = step === 3600 ? 'h1' : 'm15', nowS = Date.now() / 1000, close = Math.floor(nowS / step) * step + step;
    const id = S.endStripMethod || 'trend';
    const f = endForecast(iv, id, close);
    return { close, id, v: f.v };
  }
  function renderEndStrip() {
    const spot = st.spot;
    $('esSpot').textContent = spot != null ? U.usd(spot) : '—';
    for (const [id, step] of [['es15', 900], ['esH1', 3600]]) {
      const pr = endProjection(step);
      const el = $(id), sub = $(id + 'Sub');
      if (pr.v == null || spot == null) { el.textContent = '—'; el.className = 'es-val'; sub.textContent = `closes ${U.fmtNyTime(pr.close)} ET`; continue; }
      const pc = (pr.v - spot) / spot * 100, ch = chgFmt(pc);
      el.textContent = U.usd(pr.v, 0);
      el.className = 'es-val ' + (ch.cls === 'chg-up' ? 'up' : ch.cls === 'chg-down' ? 'down' : '');
      sub.innerHTML = `close ${U.fmtNyTime(pr.close)} ET · <span class="${ch.cls === 'chg-up' ? 'green' : ch.cls === 'chg-down' ? 'red' : ''}">${ch.txt}</span> vs spot · ${U.esc(F.methodName(pr.id))}`;
    }
  }

  // ---------- probability ranges (vol model around the trend forecast, vs Kalshi quotes) ----------
  function edgeCell(p, m) { // best side after the taker fee (same fee code as the other pages)
    if (!m) return { txt: '—', cls: 'neg' };
    const opts = [];
    if (m.yesAsk > 0 && m.yesAsk < 1) opts.push({ side: 'Yes', e: p - m.yesAsk - U.takerFeePerContract(m.yesAsk, S.contracts, 1) });
    if (m.noAsk > 0 && m.noAsk < 1) opts.push({ side: 'No', e: (1 - p) - m.noAsk - U.takerFeePerContract(m.noAsk, S.contracts, 1) });
    if (!opts.length) return { txt: '—', cls: 'neg' };
    opts.sort((a, b) => b.e - a.e); const b = opts[0];
    return b.e > 0 ? { txt: `${U.pts(b.e)} ${b.side}`, cls: 'pos' } : { txt: `${U.pts(b.e)} ${b.side}`, cls: 'neg' };
  }
  function probTable(rows, dist, center) {
    const head = '<tr><th>Strike</th><th>P(above)</th><th>Yes bid / ask</th><th>Market</th><th>Edge after fee</th></tr>';
    const body = rows.map(r => {
      const p = dist.probAbove(r.K), m = r.mkt, pm = m ? D.marketProb(m) : null, e = edgeCell(p, m);
      const q = m && (m.yesBid > 0 || m.yesAsk > 0) ? `${U.cents(m.yesBid)} / ${U.cents(m.yesAsk)}` : '—';
      return `<tr class="${Math.abs(r.K - center) === r.minD ? 'near' : ''}"><td>${U.usd(r.K, 0)}${r.tag ? ` <span class="tag">${r.tag}</span>` : ''}</td><td><b>${U.pct(p, 1)}</b></td><td>${q}</td><td>${pm != null ? U.pct(pm, 0) : '—'}</td><td class="${e.cls}">${e.txt}</td></tr>`;
    }).join('');
    return head + body;
  }
  function renderEndProb() {
    const nowS = Date.now() / 1000, basis = S.useBasis && st.basis ? st.basis.v : 0;
    if (st.spot == null || !st.c1.length) { $('endProbHead').textContent = 'Waiting for prices…'; return; }
    const out = [];
    // ---- 15-minute contract (KXBTC15M) ----
    {
      const c15 = Math.floor(nowS / 900) * 900 + 900, T = c15 - nowS, f = endForecast('m15', 'trend', c15);
      const mkt = st.m15 && Math.abs(st.m15.close - c15) < 2 ? st.m15 : null;
      $('endProb15Title').innerHTML = `<b>15-min contract</b> · closes ${U.fmtNyTime(c15)} ET · ${U.fmtCountdown(T)} left`;
      if (f.v == null || !isFinite(f.sigma)) { $('endProb15').innerHTML = ''; }
      else {
        let locked = null; if (T < 60) { const w = st.samples.filter(x => x.t >= c15 - 60); if (w.length) locked = U.mean(w.map(x => x.p)) + basis; }
        const center = f.v + basis, dist = F.dist(center, f.sigma, T, locked);
        const inc = F.DEF.strikeInc.m15, base = Math.round(center / inc) * inc, rows = [];
        for (let k = -2; k <= 2; k++) rows.push({ K: base + k * inc, mkt: null, tag: 'model' });
        if (mkt && mkt.floor) rows.push({ K: mkt.floor, mkt, tag: 'Kalshi' });
        rows.sort((a, b) => b.K - a.K); const minD = Math.min(...rows.map(r => Math.abs(r.K - center))); rows.forEach(r => r.minD = minD);
        $('endProb15').innerHTML = probTable(rows, dist, center);
        out.push(`15-min: centre ${U.usd(center, 0)}, 1σ ≈ ±${U.usd(dist.sigmaUsd, 0)}${mkt ? '' : ' · Kalshi 15-min quote unavailable, round strikes are model-only'}`);
      }
    }
    // ---- hourly contract (KXBTCD) ----
    {
      let cH = Math.floor(nowS / 3600) * 3600 + 3600;
      if (st.hourly && st.hourly.strikeTs > nowS && Math.abs(st.hourly.strikeTs - cH) < 3600 * 1.5) cH = st.hourly.strikeTs;
      const T = cH - nowS, f = endForecast('h1', 'trend', cH);
      $('endProbH1Title').innerHTML = `<b>Hourly contract</b> · closes ${U.fmtNyTime(cH)} ET · ${U.fmtCountdown(T)} left`;
      if (f.v == null || !isFinite(f.sigma)) { $('endProbH1').innerHTML = ''; }
      else {
        let locked = null; if (T < 60) { const w = st.samples.filter(x => x.t >= cH - 60); if (w.length) locked = U.mean(w.map(x => x.p)) + basis; }
        const center = f.v + basis, dist = F.dist(center, f.sigma, T, locked);
        let rows, live = false;
        if (st.hourly && st.hourly.markets && st.hourly.markets.length) {
          live = true;
          rows = st.hourly.markets.slice().sort((a, b) => Math.abs(a.level - center) - Math.abs(b.level - center)).slice(0, 9).map(m => ({ K: m.level, mkt: m, tag: '' }));
        } else {
          const inc = F.DEF.strikeInc.h1, base = Math.round(center / inc) * inc; rows = [];
          for (let k = -4; k <= 4; k++) rows.push({ K: base + k * inc, mkt: null, tag: 'model' });
        }
        rows.sort((a, b) => b.K - a.K); const minD = Math.min(...rows.map(r => Math.abs(r.K - center))); rows.forEach(r => r.minD = minD);
        $('endProbH1').innerHTML = probTable(rows, dist, center);
        out.push(`Hourly: centre ${U.usd(center, 0)}, 1σ ≈ ±${U.usd(dist.sigmaUsd, 0)}${live ? '' : ' · Kalshi hourly strikes unavailable — showing the vol model for round $100 strikes (model-only)'}`);
      }
    }
    $('endProbHead').innerHTML = out.join(' &nbsp;·&nbsp; ');
    $('endProbNote').innerHTML = `Model: lognormal around the <b>Price + small trend</b> forecast${basis ? ` (shifted by the BRTI−Coinbase basis ${U.signed(basis, 2)})` : ''}, volatility = realized 1-minute vol (60 min for the 15-min contract, 180 min for hourly) × ${endVolScale()}, scaled to the time left. Kalshi settles on the 60-second BRTI average, so the effective horizon is T − 40 s, and in the last minute the already-known seconds are locked in. “Market” = Kalshi mid-implied probability; edge = model P − ask − taker fee (${S.contracts} contracts), best side shown; the highlighted row is the strike nearest the forecast. Quotes come through the app’s /kalshi proxy. Not financial advice.`;
  }

  // ---------- backtest ----------
  const BT_HOURS = { m15: [6, 12, 24], h1: [24, 48, 96] }, BT_HOURS_DEFAULT = { m15: 24, h1: 96 };
  const bt = { token: 0, run: null, label: '', sort: { key: 'mae', asc: true }, running: false };
  const btHours = () => { const iv = endIv(), v = +((S.btHours || {})[iv]); return BT_HOURS[iv].includes(v) ? v : BT_HOURS_DEFAULT[iv]; };
  async function runEndBacktest() {
    if (bt.running) { bt.token++; bt.running = false; $('btRun').textContent = 'Run backtest'; $('btStatus').textContent = 'Cancelled.'; return; }
    const iv = endIv(), hours = btHours(), job = ++bt.token;
    bt.running = true; $('btRun').textContent = 'Cancel'; $('btProg').style.width = '0%';
    $('btStatus').textContent = `Loading ${Math.round(hours + F.DEF.hist[iv] + 3)} h of Coinbase 1-minute candles (cached after the first run)…`;
    const ok = await loadLongFor(Math.ceil(hours + F.DEF.hist[iv] + 3));
    if (job !== bt.token) return;
    if (!ok) { bt.running = false; $('btRun').textContent = 'Run backtest'; $('btStatus').innerHTML = `<span class="red">Could not load enough history${st.longErr ? ': ' + U.esc(st.longErr) : ''}. Try again shortly.</span>`; return; }
    const arr = []; for (const b of endBars().values()) arr.push(b); arr.sort((a, b) => a.t - b.t);
    const map = endBars();
    const cfg = { mode: iv, xs: arr.map(b => b.t + 60), ys: arr.map(b => b.close), endAt: C => { const b = map.get(C - 60); return b ? D.ohlc4(b) : null; },
      nowTs: Math.floor(Date.now() / 1000), hours, look: endLook(iv), damp: endDamp(), volScale: endVolScale() };
    const run = F.Backtest(cfg);
    bt.run = run; bt.label = `${iv === 'h1' ? 'Hourly' : '15-minute'} contracts · last ${hours} h · ${run.total} forecasts · trend ${fmtLook(cfg.look)} × ${cfg.damp} · vol × ${cfg.volScale} · run ${U.fmtNyTime(Date.now() / 1000)} ET`;
    bt.iv = iv; fillBtLead();
    const chunk = () => {
      if (job !== bt.token) return;
      const fin = run.step(12);
      $('btProg').style.width = (run.done / run.total * 100).toFixed(0) + '%';
      $('btStatus').textContent = fin ? '' : `Running… ${run.done} / ${run.total} forecasts`;
      renderBt();
      if (!fin) setTimeout(chunk, 0); else { bt.running = false; $('btRun').textContent = 'Run backtest'; renderBt(); }
    };
    chunk();
  }
  function fillBtLead() {
    const iv = bt.iv || endIv(), cur = $('btLead').value || 'all';
    $('btLead').innerHTML = '<option value="all">All leads</option>' + F.DEF.leads[iv].map(L => `<option value="${L}">${L} min before close</option>`).join('');
    $('btLead').value = [...$('btLead').options].some(o => o.value === cur) ? cur : 'all';
  }
  function renderBt() {
    const run = bt.run; if (!run) return;
    const rows = run.table($('btLead').value || 'all');
    const pointRows = rows.filter(r => !r.vol && r.n);
    const minOf = (arr, k) => { const v = arr.map(r => r[k]).filter(x => x != null && isFinite(x)); return v.length ? Math.min(...v) : null; };
    const maxOf = (arr, k) => { const v = arr.map(r => r[k]).filter(x => x != null && isFinite(x)); return v.length ? Math.max(...v) : null; };
    const volRows = rows.filter(r => r.vol && r.n);
    const best = { mae: minOf(pointRows, 'mae'), maePct: minOf(pointRows, 'maePct'), rmse: minOf(pointRows, 'rmse'), hit: maxOf(pointRows, 'hit'), vsSpot: maxOf(pointRows, 'vsSpot'), brier: minOf(volRows, 'brier'), ll: minOf(volRows, 'll') };
    const cov = (r, k, tgt) => r[k] == null ? null : Math.abs(r[k] - tgt);
    const bc50 = Math.min(...volRows.map(r => cov(r, 'c50', 50)).filter(x => x != null)), bc80 = Math.min(...volRows.map(r => cov(r, 'c80', 80)).filter(x => x != null));
    const cols = [['name', 'Method'], ['mae', 'MAE $'], ['maePct', 'MAE %'], ['rmse', 'RMSE $'], ['hit', 'Direction hit'], ['vsSpot', 'MAE vs Spot'], ['brier', 'Brier'], ['ll', 'Log loss'], ['c50', '50% band cover'], ['c80', '80% band cover'], ['n', 'n']];
    const sk = bt.sort.key, asc = bt.sort.asc;
    const val = (r, k) => k === 'name' ? r.name : (r[k] == null || !isFinite(r[k]) ? null : r[k]);
    const sorted = rows.slice().sort((a, b) => { const x = val(a, sk), y = val(b, sk); if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1; return (x < y ? -1 : x > y ? 1 : 0) * (asc ? 1 : -1); });
    const bestRow = pointRows.length ? pointRows.reduce((a, b) => b.mae < a.mae ? b : a) : null;
    const f = (x, d) => x == null || !isFinite(x) ? '—' : x.toFixed(d);
    const cell = (r, k) => {
      if (r.n === 0) return '—';
      switch (k) {
        case 'mae': return r.vol ? '—' : U.usd(r.mae, 0);
        case 'maePct': return r.vol ? '—' : f(r.maePct, 3) + '%';
        case 'rmse': return r.vol ? '—' : U.usd(r.rmse, 0);
        case 'hit': return r.vol || r.hit == null ? '—' : (r.hit * 100).toFixed(0) + '%';
        case 'vsSpot': return r.vol || r.vsSpot == null ? '—' : (r.vsSpot >= 0 ? '+' : '') + r.vsSpot.toFixed(1) + '%';
        case 'brier': return r.vol ? f(r.brier, 4) : '—';
        case 'll': return r.vol ? f(r.ll, 4) : '—';
        case 'c50': return r.vol ? f(r.c50, 0) + '%' : '—';
        case 'c80': return r.vol ? f(r.c80, 0) + '%' : '—';
        case 'n': return String(r.n);
      }
    };
    const isBest = (r, k) => {
      if (r.n === 0) return false;
      if (k === 'c50') return r.vol && cov(r, 'c50', 50) === bc50;
      if (k === 'c80') return r.vol && cov(r, 'c80', 80) === bc80;
      return best[k] != null && r[k] != null && Math.abs(r[k] - best[k]) < 1e-12 && (['brier', 'll'].includes(k) ? r.vol : !r.vol);
    };
    $('btTable').innerHTML = '<tr>' + cols.map(([k, n]) => `<th data-k="${k}" class="${sk === k ? 'sorted' + (asc ? ' asc' : '') : ''}">${n}</th>`).join('') + '</tr>' +
      sorted.map(r => `<tr class="${r === bestRow ? 'best' : ''}${r.vol ? ' volrow' : ''}">` + cols.map(([k]) => k === 'name' ? `<td>${U.esc(r.name)}${r === bestRow ? ' <span class="tag ok">best MAE</span>' : ''}</td>` : `<td class="${isBest(r, k) ? 'bc' : ''}">${cell(r, k)}</td>`).join('') + '</tr>').join('');
    document.querySelectorAll('#btTable th').forEach(th => th.onclick = () => { const k = th.dataset.k; bt.sort = { key: k, asc: bt.sort.key === k ? !bt.sort.asc : (k === 'hit' || k === 'vsSpot' ? false : true) }; renderBt(); });
    const skipTxt = run.skipped ? ` · ${run.skipped} skipped (missing candles)` : '';
    if (!bt.running) $('btStatus').innerHTML = `<b>${U.esc(bt.label)}</b>${skipTxt}${bestRow ? ` · <b class="green">Best: ${U.esc(bestRow.name)}</b> (MAE ${U.usd(bestRow.mae, 0)} / ${f(bestRow.maePct, 3)}%${bestRow.vsSpot != null && bestRow.id !== 'spot' ? `, ${bestRow.vsSpot >= 0 ? '+' : ''}${bestRow.vsSpot.toFixed(1)}% vs Spot` : ''})` : ''}`;
    $('btNote').innerHTML = `Each block close is forecast at the lead times in the Lead menu (${run.leads.join(', ')} min before close) using <b>only</b> 1-minute closes up to that moment (the “spot” is the last 1-minute close; polynomials fit the default ${F.DEF.hist[bt.iv || endIv()]}-hour history; trend and vol use the settings above). The target is the settlement proxy at the close (OHLC4 of the Coinbase 1-minute bar before the mark). MAE/RMSE are in dollars and % of the ending; direction hit = forecast and outcome move the same way versus the spot at forecast time (n/a for Spot, which never calls a direction; unchanged outcomes excluded). The vol model is scored on P(ending above strike) for 5 round strikes around the spot-at-forecast-time (±$${F.DEF.strikeInc[bt.iv || endIv()]} steps): lower Brier / log loss is better (always saying 50% scores Brier 0.25 / log loss 0.693); band cover should be near 50% and 80%. The vol model uses realized volatility only (no clock-hour blend, no calibration, no BRTI basis). Past performance is no guarantee. Click a column header to sort.`;
  }

  function renderEnd() {
    renderEndStrip();
    renderEndChart();
    renderEndProb();
    const iv = endIv(), step = endStep();
    if (!st.c1.length) {
      $('endSummary').textContent = 'Waiting for Coinbase 1-minute candles…';
      $('endTable').innerHTML = ''; $('endNote').textContent = '';
      return;
    }
    const rows = endRows();
    const done = rows.filter(r => !r.live);
    const signed = done.map(r => chgFmt(r.pct));
    const nUp = signed.filter(s => s.cls === 'chg-up').length;
    const nDown = signed.filter(s => s.cls === 'chg-down').length;
    const nFlat = signed.filter(s => s.cls === 'chg-flat').length;
    const abs = done.filter(r => r.pct != null && isFinite(r.pct)).map(r => Math.abs(r.pct));
    const avgAbs = abs.length ? abs.reduce((s, x) => s + x, 0) / abs.length : null;
    const missing = done.filter(r => r.endPx == null || r.pct == null).length;
    const loading = iv === 'h1' && (st.longBusy || !st.cLong);
    $('endTableTitle').innerHTML = `${iv === 'h1' ? 'Last 96 hours · hourly endings' : 'Last 24 hours · 15-minute endings'} <span class="tag proxy">BRTI proxy: Coinbase 60-second average</span>`;
    $('endSummary').innerHTML = `<b>${nUp} up</b> · <b>${nDown} down</b>${nFlat ? ` · ${nFlat} unchanged` : ''} · avg absolute move <b>${avgAbs != null ? avgAbs.toFixed(2) + '%' : '—'}</b> across ${done.length - missing} completed blocks${missing ? ` <span class="muted">(${missing} incomplete${loading ? ' — loading older 1-minute history…' : ''})</span>` : ''}${st.longErr && iv === 'h1' ? ` <span class="red">History load error: ${U.esc(st.longErr)}</span>` : ''}`;
    const head = `<tr><th>% change</th><th>Block end (ET)</th><th>Ending price</th></tr>`;
    const body = rows.map(r => {
      const ch = chgFmt(r.pct);
      const lab = iv === 'h1'
        ? new Date(r.end * 1000).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric' })
        : U.fmtNyTime(r.end);
      const time = r.live ? '<span class="dot"></span>In progress <span class="tag">live</span>' : lab;
      const cls = (r.live ? 'live ' : '') + (ch.cls || '');
      return `<tr class="${cls}"><td class="${ch.cls}">${ch.txt}</td><td>${time}</td><td>${U.usd(r.endPx)}</td></tr>`;
    }).join('');
    $('endTable').innerHTML = head + body;
    $('endNote').innerHTML = `Ending price is a proxy for Kalshi’s BRTI 60-second average at each ${iv === 'h1' ? 'top-of-hour (:00)' : ':00 / :15 / :30 / :45'} mark (America/New_York). Coinbase does not publish 1-second prices, so every completed block — in both modes, including the oldest hourly rows — uses the <b>OHLC4</b> average (open + high + low + close) / 4 of the real Coinbase 1-minute candle immediately before the mark (the bar starting 60 seconds earlier). The in-progress row shows the live Coinbase spot versus the last completed ending. % change = (ending − previous block’s ending) / previous ending. Newest first; ${END_TABLE_ROWS[iv] + 1} marks are fetched so the oldest row has a previous value${iv === 'h1' ? ' (hourly mode loads ~100 h of 1-minute candles on first use)' : ''}. Not official BRTI.`;
  }

  // ---------- model text ----------
  function renderModelText() {
    $('modelText').innerHTML = `<h3>How KalshiBTC works</h3>
    <p><b>What settles the market.</b> Kalshi's hourly Bitcoin markets (KXBTCD) and 15-minute markets (KXBTC15M) settle on the simple average of the CF Benchmarks Bitcoin Real-Time Index (BRTI) over the 60 seconds before the settlement time. BRTI itself is licensed and not available to this page, so the live price here is <b>Coinbase BTC-USD, a proxy</b>. When Kalshi data is reachable, the app reads real BRTI 60-second averages from settled 15-minute markets (one every 15 minutes, about 10 days back) and uses them for the previous-hour baseline, the price to beat, a BRTI-minus-Coinbase basis, and scoring.</p>
    <p><b>The price model.</b> The settlement is modeled as lognormal around the current price (optionally Student-t for fat tails). The spread comes from a blend of recent realized volatility (1-minute Coinbase returns over your chosen window) and the volatility typical for this clock hour (30 days of hourly Coinbase candles). The horizon is the time left to settlement. Because the settlement is a 60-second average, we approximate it by shortening the horizon by 40 seconds (the average over the last minute moves like a single price 40 seconds earlier). In the final minute the seconds already elapsed are treated as locked; their value is estimated from Coinbase samples the page collected (proxy), because second-level BRTI is not public. P(settlement ≥ level) is read straight from this distribution.</p>
    <p><b>Trends.</b> Four signals: 30-minute momentum, direction since midnight ET, the two combined, and the time-of-day pattern. For each, the app looks back over 14 days of 5-minute Coinbase candles and counts how often BTC finished the hour above its price at this same minute of the hour when the signal was in the same state. Each trend is weighted by its accuracy at this clock hour (shrunk toward its overall accuracy, because each clock hour has only about 14 samples). The weighted result tilts the distribution's center.</p>
    <p><b>Calibration.</b> Every past hour is replayed walk-forward (stats from earlier hours only). Two factors, one scaling the trend tilt and one scaling volatility, are fitted so predicted chances match how often things happened. Calibration uses Coinbase outcomes (proxy), not BRTI, because Coinbase history is longer.</p>
    <p><b>Kalshi blend.</b> When Kalshi prices are reachable, each level's chance is blended with the Kalshi mid price (default 70% Kalshi). The app leans away from Kalshi (default 40% Kalshi) only when the trends point the opposite way from Kalshi's lean. Without Kalshi data everything is model-only and labeled that way.</p>
    <p><b>Edge and fees.</b> Edge = chance to win − ask price − Kalshi taker fee. The fee follows Kalshi's published schedule (effective July 7, 2026): round up 0.07 × contracts × P × (1 − P), with a fee multiplier of 1 on KXBTCD and KXBTC15M. A side is recommended only when the edge after fees is at least ${S.noisePts} probability points; anything smaller is treated as noise.</p>
    <p><b>Data sources.</b> Coinbase Exchange candles and Coinbase spot (direct from the browser). Kalshi public API <code>api.elections.kalshi.com/trade-api/v2</code>: it rejects requests from web pages (403 on a browser Origin), so Kalshi data only appears when this app is served by <code>node server.js</code>, which exposes a same-origin <code>/kalshi</code> proxy. Nothing here is financial advice.</p>
    <p class="small muted">Data status: ${D.status.kalshiMode === 'none' ? 'Kalshi unavailable in this browser.' : D.status.kalshiMode === 'proxy' ? 'Kalshi via same-origin proxy.' : 'Kalshi checking…'} ${st.bt ? `Backtest: ${st.bt.points.length} hour-minute points in ${Math.round(st.btMs)} ms.` : ''}</p>`;
  }
  // ---------- main loop ----------
  function tick() {
    const c = compute(); st.cur = c;
    renderHeader(c);
    const p = S.page;
    try {
      if (p === 'price') renderPrice(c); else if (p === 'updown') renderUpDown(c); else if (p === 'ladder') renderLadder(c);
      else if (p === 'm15') renderM15(); else if (p === 'endings') renderEnd(); else if (p === 'trends') renderTrends(c); else if (p === 'tools') { renderWhatIf(c); }
      else if (p === 'model') renderModelText();
    } catch (e) { console.error(e); }
    checkAlerts(c); logLive(c);
    const errs = [...new Set(Object.values(st.err).filter(Boolean))]; $('footData').textContent = errs.length ? 'Data notice: ' + errs[0].slice(0, 160) : '';
  }
  let trackDirty = true;
  function showPage(p) {
    S.page = p; save();
    document.querySelectorAll('.page').forEach(s => s.classList.toggle('active', s.id === 'page-' + p));
    document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.page === p));
    if (location.hash !== '#' + p) history.replaceState(null, '', '#' + p);
    tick(); if (p === 'track') renderTrack(st.cur); if (p === 'tools') renderAlerts(); if (p === 'model') renderModelText();
  }
  function bind() {
    document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => showPage(b.dataset.page));
    window.addEventListener('hashchange', () => { const p = pageFromHash(); if (location.hash === '#h6') history.replaceState(null, '', '#endings'); if (p && p !== S.page && $('page-' + p)) showPage(p); });
    document.querySelectorAll('#rangeBtns button').forEach(b => { b.classList.toggle('active', b.dataset.r === S.range); b.onclick = () => { S.range = b.dataset.r; save(); document.querySelectorAll('#rangeBtns button').forEach(x => x.classList.toggle('active', x === b)); tick(); }; });
    document.querySelectorAll('#overlays input').forEach(i => { i.checked = !!S.overlays[i.dataset.ov]; i.onchange = () => { S.overlays[i.dataset.ov] = i.checked; save(); tick(); }; });
    document.querySelectorAll('#endPolySel [data-poly]').forEach(i => {
      i.checked = (S.endPoly || []).includes(+i.dataset.poly);
      i.onchange = () => { S.endPoly = [...document.querySelectorAll('#endPolySel [data-poly]:checked')].map(x => +x.dataset.poly).sort((a, b) => a - b); save(); tick(); };
    });
    const fillEndHist = () => { const iv = endIv(); $('endInterval').value = iv; $('endHist').innerHTML = END_HIST[iv].map(h => `<option value="${h}">${h} h${h === END_HIST_DEFAULT[iv] ? ' (default)' : ''}</option>`).join(''); $('endHist').value = String(endHist()); };
    fillEndHist();
    const fillEndLook = () => { const iv = endIv(); $('endLook').innerHTML = (iv === 'h1' ? [120, 180, 240] : [30, 45, 60]).map(m => `<option value="${m}">${fmtLook(m)}${m === F.DEF.look[iv] ? ' (default)' : ''}</option>`).join(''); $('endLook').value = String(endLook(iv)); };
    const fillBtHours = () => { const iv = endIv(); $('btHours').innerHTML = BT_HOURS[iv].map(h => `<option value="${h}">${h} h${h === BT_HOURS_DEFAULT[iv] ? ' (default)' : ''}</option>`).join(''); $('btHours').value = String(btHours()); };
    fillEndLook(); fillBtHours(); fillBtLead();
    $('endInterval').onchange = e => { S.endInterval = e.target.value === 'h1' ? 'h1' : 'm15'; save(); fillEndHist(); fillEndLook(); fillBtHours(); tick(); };
    $('endLook').onchange = e => { S.trendLook = Object.assign({}, S.trendLook, { [endIv()]: +e.target.value }); save(); tick(); };
    $('endDamp').value = String(endDamp()); $('endDamp').onchange = e => { S.trendDamp = +e.target.value; save(); tick(); };
    $('endVolScale').value = String(endVolScale()); $('endVolScale').onchange = e => { S.volScale = +e.target.value; save(); tick(); };
    $('endBands').checked = S.endBands !== false; $('endBands').onchange = e => { S.endBands = e.target.checked; save(); tick(); };
    document.querySelectorAll('#endPolySel [data-line]').forEach(i => { i.checked = !!(S.endLines || {})[i.dataset.line]; i.onchange = () => { S.endLines = Object.assign({}, S.endLines, { [i.dataset.line]: i.checked }); save(); tick(); }; });
    $('endStripMethod').innerHTML = F.METHODS.map(m => `<option value="${m.id}">${m.name}</option>`).join(''); $('endStripMethod').value = S.endStripMethod || 'trend';
    $('endStripMethod').onchange = e => { S.endStripMethod = e.target.value; save(); tick(); };
    $('btHours').onchange = e => { S.btHours = Object.assign({}, S.btHours, { [endIv()]: +e.target.value }); save(); };
    $('btLead').onchange = () => renderBt();
    $('btRun').onclick = runEndBacktest;
    $('endHist').onchange = e => { S.endHist = Object.assign({}, S.endHist, { [endIv()]: +e.target.value }); save(); tick(); };
    document.querySelectorAll('#baseSel button').forEach(b => b.onclick = () => { S.baseline = b.dataset.base; save(); tick(); });
    $('ladMinus').onclick = () => { S.ladderHalf = Math.max(500, S.ladderHalf - 500); save(); tick(); };
    $('ladPlus').onclick = () => { S.ladderHalf = Math.min(5000, S.ladderHalf + 500); save(); tick(); };
    $('ladCompare').onchange = e => { S.compare = e.target.checked; save(); tick(); };
    $('mFamily').onchange = e => { S.m15Family = e.target.value; save(); tick(); };
    $('mVolWin').onchange = e => { S.m15VolWin = +e.target.value; save(); tick(); };
    $('mNu').onchange = e => { S.nu = Math.max(2.5, +e.target.value || 4); save(); tick(); };
    document.querySelectorAll('#settingsForm [data-s]').forEach(el => {
      const k = el.dataset.s; if (el.type === 'checkbox') el.checked = !!S[k]; else el.value = S[k];
      el.onchange = () => { const v = el.type === 'checkbox' ? el.checked : (el.type === 'number' ? +el.value : (/^\d+$/.test(el.value) ? +el.value : el.value)); S[k] = v; save(); if (k === 'volW') runBacktest(); tick(); };
    });
    $('replaySel').onchange = () => renderReplay(trackRows());
    const alType = $('alType'); alType.onchange = () => { const t = alType.value; $('alLevelWrap').classList.toggle('hidden', t !== 'levelAbove'); $('alSideWrap').classList.toggle('hidden', t !== 'side'); $('alValWrap').classList.toggle('hidden', t === 'side'); };
    $('alAdd').onclick = () => { const l = alerts(); l.push({ type: alType.value, value: +$('alVal').value, level: +$('alLevel').value || (st.cur ? Math.round(st.cur.Sx / 100) * 100 : 0), side: $('alSide').value }); saveAlerts(l); renderAlerts(); toast('Alert added: ' + alertText(l[l.length - 1])); };
    $('alNotif').onclick = async () => { if (!window.Notification) return toast('This browser does not support notifications; in-page alerts will still show.'); const r = await Notification.requestPermission(); toast('Notifications: ' + r); };
    $('wiSlider').oninput = e => { $('wiMove').value = e.target.value; };
    $('wiMove').oninput = e => { $('wiSlider').value = e.target.value; };
    $('wiApply').onclick = () => { const mv = +$('wiMove').value || 0; const mn = $('wiMin').value === '' ? null : U.clamp(+$('wiMin').value, 0, 60); st.whatIf = (mv || mn != null) ? { move: mv, min: mn } : null; tick(); };
    $('wiReset').onclick = resetWhatIf;
    window.addEventListener('resize', () => { tick(); if (S.page === 'track') renderTrack(st.cur); });
  }
  async function start() {
    bind();
    const p0 = pageFromHash(); showPage(p0 && $('page-' + p0) ? p0 : S.page);
    await pollSpot(); tick();
    await Promise.all([loadHistory(), D.kalshiDetect().then(() => Promise.all([pollKalshi(), pollBrti()]))]);
    computeBasis(); tick(); if (S.page === 'track') renderTrack(st.cur);
    pollM15Candles();
    setInterval(tick, 1000);
    setInterval(pollSpot, 2000);
    setInterval(pollC1, 20000);
    setInterval(() => { if (D.status.kalshiMode !== 'none') pollKalshi(); }, 5000);
    setInterval(() => { if (D.status.kalshiMode !== 'none') { pollBrti(); pollM15Candles(); } }, 30000);
    setInterval(async () => { await loadHistory(); if (S.page === 'track') renderTrack(st.cur); }, 10 * 60 * 1000);
    setInterval(() => { if (S.page === 'track') renderTrack(st.cur); }, 60000);
  }
  start();
})(window.KB);
