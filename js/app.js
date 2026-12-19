/* KalshiBTC — app state, polling, rendering */
(function (KB) {
  const { U, D, M, C } = KB; const $ = id => document.getElementById(id);
  // ---------- settings ----------
  const DEFAULTS = { family: 'normal', nu: 4, volWin: 60, volW: 0.5, useBasis: true, useCal: true, wMktAgree: 0.7, wMktDisagree: 0.4, edgeMode: 'blend', noisePts: 2, contracts: 100,
    baseline: 'prev', ladderHalf: 500, compare: true, range: '3H', overlays: { ema: true, reg: false, dayOpen: true, base: true, cone: true, brti: false }, m15Family: 'normal', m15VolWin: 30, endPoly: [3, 4], endInterval: 'm15', endHist: { m15: 6, h1: 24 }, endLines: { spot: false, trend: true }, endBands: true, endStripMethod: 'trend', trendLook: { m15: 45, h1: 180 }, trendDamp: 0.4, volScale: 1, btHours: { m15: 24, h1: 96 }, stDays: 30, stSlot: 'auto', stSort: { key: 'slot', asc: true }, pfHist: 3, pfMA: { ema15: true, sma60: true }, pfTrend: true, pfFits: null, pfFitsAuto: true, page: 'price', showTooltip: false, sxDays: 90, sxStep: 900, sxType: 'auto', sxWd: 'today' };
  const S = Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem('kbtc.settings') || '{}'));
  S.overlays = Object.assign({}, DEFAULTS.overlays, S.overlays || {});
  if (!Array.isArray(S.endPoly) || !S.endPoly.length) S.endPoly = DEFAULTS.endPoly.slice();
  S.endHist = Object.assign({}, DEFAULTS.endHist, S.endHist || {});
  S.endLines = Object.assign({}, DEFAULTS.endLines, S.endLines || {}); S.trendLook = Object.assign({}, DEFAULTS.trendLook, S.trendLook || {}); S.btHours = Object.assign({}, DEFAULTS.btHours, S.btHours || {});
  if (S.page === 'h6') S.page = 'endings'; // old route alias
  const pageFromHash = () => { let p = location.hash.slice(1); if (p === 'h6') p = 'endings'; return p; }; // #h6 is an alias for #endings
  const save = () => localStorage.setItem('kbtc.settings', JSON.stringify(S));
  KB.C.showTooltip = !!S.showTooltip;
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

  // =====================================================================================================
  // 15-MIN PAGE (new): decision panel, ensemble + bet rating, prediction graph, same-time trends
  // =====================================================================================================
  const ST = KB.ST, P = KB.P;
  const CLOSE_MARK = ts => Math.floor(ts / 900) * 900 + 900;
  const fmtPct2 = (x, sign) => x == null || !isFinite(x) ? '—' : (sign && x > 0 ? '+' : '') + x.toFixed(2) + '%';

  // ---- same-time data: /api/endings (server cache) with a browser fallback ----
  st.sameId = 0;
  async function loadSame(force) {
    const days = Math.min(180, (+S.stDays || 30) + 2);
    if (st.sameBusy) return; if (!force && st.same && st.same.days >= days && !st.same.building) return;
    st.sameBusy = true;
    try {
      let j = null;
      try { const r = await fetch(`/api/endings?days=${days}`, { cache: 'no-store' }); if (r.ok) j = await r.json(); else st.sameErr = 'server cache warming up (' + r.status + ')'; } catch (e) { st.sameErr = String(e.message || e); }
      if (j && j.ok) {
        st.same = { id: ++st.sameId, src: 'server', days, start: j.start, step: j.step, px: j.px, ex: j.ex, counts: j.counts, status: j.status, building: !!(j.status && (j.status.building || j.status.exactDays + 1 < days)) };
        st.sameErr = null;
      } else if (!st.same || st.same.days < days) {
        // fallback: Coinbase 15-minute candles straight from the browser (approximation: close of the bar ending at the mark)
        const now = Math.floor(Date.now() / 900) * 900, start = now - days * 86400;
        const rows = await D.candles(900, start - 900, now);
        const px = [], ex = []; const map = new Map(rows.map(b => [b.t + 900, b.close]));
        for (let m = start; m <= now; m += 900) { const v = map.get(m); px.push(v == null ? null : v); ex.push(v == null ? '-' : '0'); }
        st.same = { id: ++st.sameId, src: 'browser', days, start, step: 900, px, ex: ex.join(''), counts: { exact: 0, approx: px.filter(x => x != null).length, total: px.length }, status: null, building: false };
        st.sameErr = null;
      }
    } catch (e) { st.sameErr = String(e.message || e); }
    st.sameBusy = false; st.sameAt = Date.now();
  }
  function ensureSame() {
    const days = Math.min(180, (+S.stDays || 30) + 2);
    if (st.sameBusy) return;
    const stale = st.same && st.same.building && Date.now() - (st.sameAt || 0) > 10000;   // poll while the server is still building exact history
    if (!st.same || st.same.days < days || stale || (st.sameErr && Date.now() - (st.sameAt || 0) > 8000)) loadSame();
  }
  function sameMap() {
    const sm = st.same, lastC1 = st.c1.length ? st.c1[st.c1.length - 1].t : 0, key = (sm ? sm.id : 0) + ':' + lastC1;
    if (st._sameKey === key) return st._sameMap;
    const m = new Map();
    if (sm) for (let i = 0; i < sm.px.length; i++) if (sm.px[i] != null) m.set(sm.start + i * sm.step, sm.px[i]);
    for (const b of st.c1) { const mk = b.t + 60; if (mk % 900 === 0) m.set(mk, ohlc4(b)); } // exact 1-minute endings for the last ~26 h
    st._sameKey = key; st._sameMap = m; st._sameStats = null; st._todKey = null; return m;
  }
  function sameStats() {
    const m = sameMap(), nowS = Date.now() / 1000, days = +S.stDays || 30, key = days + ':' + ST.dateKey(nowS) + ':' + st._sameKey;
    if (st._sameStats && st._sameStatsKey === key) return st._sameStats;
    st._sameStats = ST.compute(m, days, nowS); st._sameStatsKey = key; return st._sameStats;
  }
  function todHist() { const m = sameMap(); if (!st._todKey || st._todKey !== st._sameKey) { st.todHist = P.buildTodHist(m); st._todKey = st._sameKey; } return st.todHist; }

  // ---- ensemble weights (trained in the background from the last 96 h of 1-minute candles) ----
  const ENS_NEED_H = () => P.CFG.trainHours + 6 + 24 + 2; // training window + poly history + the 24 h check
  function ensData() {
    const map = endBars(), arr = []; for (const b of map.values()) arr.push(b); arr.sort((a, b) => a.t - b.t);
    return { xs: arr.map(b => b.t + 60), ys: arr.map(b => b.close), endAt: C => { const b = map.get(C - 60); return b ? D.ohlc4(b) : null; }, tod: todHist() };
  }
  function ensTick() {
    const e = st.ens || (st.ens = { model: null, at: 0, busy: false, check: null, checkBusy: false });
    const now = Date.now() / 1000;
    ensureLong(ENS_NEED_H());
    if (!st.cLong || st.longFrom == null || st.longFrom > now - (ENS_NEED_H()) * 3600 + 900) return;  // history still loading
    if (!st.same) return;
    if (!e.busy && (!e.model || now - e.at > 1800 || (e.todSrc !== st._sameKey && now - e.at > 120 && (st.same.id !== e.sameId)))) {
      e.busy = true; const tr = P.Trainer(ensData(), now, {}); e.sameId = st.same.id; e.todSrc = st._sameKey;
      const run = () => { if (tr.step(12)) { const m = tr.model(); if (m) { e.model = m; e.at = Date.now() / 1000; e.n = tr.rows.length; } e.busy = false; if (!e.check && !e.checkBusy) startCheck(); } else setTimeout(run, 0); };
      run();
    }
  }
  function startCheck() {
    const e = st.ens; e.checkBusy = true; const now = Math.floor(Date.now() / 1000);
    const wf = P.WalkForward({ data: ensData(), nowTs: now, testHours: 24 });
    const run = () => { if (wf.step(12)) { e.check = wf.result(); e.checkBusy = false; } else setTimeout(run, 0); };
    run();
  }
  // fit-accuracy grid: MAE of every (window, order) polynomial over the last 24 h at 5/10/14 min before each 15-min close
  const FIT_WINS = [15, 30, 60, 180, 360], FIT_DEGS = [1, 2, 3, 4, 5, 6];
  const winLabel = w => w >= 60 ? (w / 60) + ' h' : w + ' min';
  const ordLabel = d => ['', '1st', '2nd', '3rd', '4th', '5th', '6th'][d];
  function startFitGrid() {
    if (st.fitBusy) return; st.fitBusy = true; const data = ensData(), now = Math.floor(Date.now() / 1000), last = Math.floor(now / 900) * 900;
    const jobs = []; for (let b = 0; b < 96; b++) for (const L of P.CFG.leads) jobs.push([last - b * 900, L]);
    const res = {}; let pos = 0;
    const add = (k, f, end) => { if (f == null) return; const r = res[k] || (res[k] = { n: 0, ae: 0 }); r.n++; r.ae += Math.abs(f - end) / end * 100; };
    const run = () => {
      const t0 = Date.now();
      while (pos < jobs.length && Date.now() - t0 < 12) {
        const [C, L] = jobs[pos++], tf = C - L * 60, end = data.endAt(C); if (end == null) continue;
        let a = 0, c = data.xs.length; while (a < c) { const m = (a + c) >> 1; if (data.xs[m] <= tf) a = m + 1; else c = m; } const hi = a - 1; if (hi < 400) continue;
        const hx = data.xs.slice(hi - 400, hi + 1), hy = data.ys.slice(hi - 400, hi + 1);
        add('spot', hy[hy.length - 1], end);
        for (const w of FIT_WINS) for (const d of FIT_DEGS) add(w + '/' + d, F.polyCenter(hx, hy, tf, C, w, d), end);
      }
      if (pos < jobs.length) return setTimeout(run, 0);
      const rows = []; for (const w of FIT_WINS) for (const d of FIT_DEGS) { const r = res[w + '/' + d]; if (r && r.n) rows.push({ w, d, mae: r.ae / r.n, n: r.n }); }
      rows.sort((a, b) => a.mae - b.mae);
      st.fitGrid = { rows, spot: res.spot ? res.spot.ae / res.spot.n : null, best: rows[0] || null, at: Date.now() };
      st.fitBusy = false; st._pfFitsKey = null;
      if (S.pfFitsAuto && st.fitGrid.best) { S.pfFits = [{ w: st.fitGrid.best.w, d: st.fitGrid.best.d }]; save(); }
    };
    run();
  }
  const fitMae = (w, d) => { const g = st.fitGrid; if (!g) return null; const r = g.rows.find(x => x.w === w && x.d === d); return r ? r.mae : null; };

  // ---- live ensemble for the current KXBTC15M contract ----
  function liveEnsemble(q) {
    if (!q || st.spot == null || !q.beat) return null;
    const nowS = Date.now() / 1000, bars = endBarSeries(7);
    if (bars.length < 400) return null;
    const hx = bars.map(p => p[0]), hy = bars.map(p => p[1]); hx.push(nowS); hy.push(st.spot);
    const tod = P.todRate(todHist(), P.slotOf(q.w1), q.w1 - 900, P.CFG.tod_days);
    const f = P.features(hx, hy, nowS, q.w1, { tod, volScale: endVolScale() }); if (!f) return null;
    const basis = q.basis || 0, e = st.ens && st.ens.model ? st.ens : null, model = e ? e.model : null;
    let locked = null; if (q.T < 60) { const w = st.samples.filter(x => x.t >= q.w1 - 60); if (w.length) locked = U.mean(w.map(x => x.p)) + basis; }
    const strike = q.beat.v, pUpOf = eta => P.probUp(f, strike, 1 / (1 + Math.exp(-eta)), basis, locked);
    const pSpot = P.probUp(f, strike, 0.5, basis, locked), pTrend = P.probUp(f, strike, U.normCdf(f.z.trend), basis, locked);
    const eta = model ? P.eta(model, f.z) : null, contrib = model ? P.contributions(model, f.z) : null;
    const pUp = model ? pUpOf(eta) : pTrend;
    const parts = contrib ? contrib.map(c => ({ id: c.id, z: c.z, beta: c.beta, c: c.c, effect: pUp - pUpOf(eta - c.c) })) : null;
    // agreement: votes of the baseline vol model and each learned signal contribution
    const votes = [{ up: pSpot >= 0.5 ? 1 : -1 }].concat(contrib ? contrib.map(c => ({ up: Math.abs(c.c) < 0.02 ? 0 : (c.c > 0 ? 1 : -1) })) : [{ up: f.z.trend > 0.05 ? 1 : f.z.trend < -0.05 ? -1 : 0 }]);
    const share = s => votes.reduce((a, v) => a + (v.up === s ? 1 : v.up === 0 ? 0.5 : 0), 0) / votes.length;
    return { f, pUp, pSpot, pTrend, eta, parts, tod, basis, trained: !!model, nTrain: e ? e.n : 0, agree: { UP: share(1), DOWN: share(-1) }, strike, votes };
  }

  // ---- comprehensive 15-min model (js/m15model.js + js/m15coef.js): per-minute ridge-logistic on the vol-band odds + trend signals ----
  const MM = KB.MM;
  const metaDate = ts => ts == null ? '—' : new Date(typeof ts === 'number' ? ts * 1000 : ts).toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric' });
  function modelMetaLine(coef) { const md = coef && coef.meta; if (!md) return ''; return `Model last updated: <b>${metaDate(md.modelUpdated)}</b> · data through ${metaDate(md.trainedThrough)} · last checked ${metaDate(md.lastChecked)}` + (md.headline ? ` · <span class="muted">${U.esc(md.headline)}</span>` : ''); }
  const CM_GROUP = { lv: 'vol', vr: 'vol', lvvr: 'vol', m1: 'mom', m5: 'mom', m15: 'mom', m30: 'mom', m60: 'mom', ema15: 'ema', cross: 'ema', e60s: 'ema', pb1: 'prev', pb2: 'prev', streak: 'prev', lin30: 'poly', q60: 'poly', upv15: 'vflow', upv60: 'vflow', vwm15: 'vflow', vz15: 'vflow' };
  const CM_GNAME = { vol: 'Volatility bands (distance to price to beat)', mom: 'Momentum 1–60 min', ema: 'EMA 15 / EMA 5×60 / EMA 60 slope', prev: 'Previous blocks & streak', poly: 'Polynomial fits (30-min linear, 60-min quadratic)', vflow: 'Volume flow (Coinbase 1-min: up-volume share 15/60 min, volume-weighted momentum, volume vs 24 h)' };
  function compModel(q) {
    const coef = KB.M15COEF; if (!coef || !MM || !q || !q.beat || st.spot == null) return null;
    const nowS = Date.now() / 1000, bars = endBars(), lastT = Math.floor(nowS / 60) * 60 - 60;   // bar start of the last complete minute
    const N = 1500, cl = new Float64Array(N + 1), op = new Float64Array(N + 1), vv = new Float64Array(N + 1); let have = 0, last = NaN;
    for (let j = 0; j < N; j++) { const b = bars.get(lastT - (N - 1 - j) * 60); if (b) { last = b.close; have++; op[j] = b.open; vv[j] = b.vol || 0; } else op[j] = last; cl[j] = last; }
    if (have < N * 0.9) return null;
    for (let j = 0; j < N && !(cl[j] > 0); j++) { const f = cl.find(v => v > 0); cl[j] = f; op[j] = f; }  // back-fill a leading gap
    for (let j = 0; j < N; j++) if (!(op[j] > 0)) op[j] = cl[j];
    cl[N] = st.spot; op[N] = cl[N - 1]; vv[N] = 0;                                                                           // live price as the current point
    const elapsed = (nowS - q.w0) / 60, mdl = MM.modelFor(coef, Math.floor(clampN(elapsed, 0, 14)));
    const w = sameMap(), e0 = w.get(q.w0), e1 = w.get(q.w0 - 900), e2 = w.get(q.w0 - 1800);
    const prev = [e0 && e1 ? e0 / e1 - 1 : NaN, e1 && e2 ? e1 / e2 - 1 : NaN];
    let streak = 0, dir = 0; for (let j = 0; j < 12; j++) { const a = w.get(q.w0 - j * 900), b = w.get(q.w0 - (j + 1) * 900); if (!a || !b) break; const d = a >= b ? 1 : -1; if (!dir) dir = d; if (d !== dir) break; streak += d; }
    const sig = MM.sig(cl, N, 60); if (!(sig > 0)) return null;
    let locked = null; if (q.T < 60) { const ws = st.samples.filter(x => x.t >= q.w1 - 60); if (ws.length) locked = U.mean(ws.map(x => x.p)) + (q.basis || 0); }
    const d = M.dist({ S: st.spot + (q.basis || 0), Tsec: q.T, sigmaMin: sig, pDir: 0.5, family: 'normal', lockedAvg: locked });
    const pVol = d.probAbove(q.beat.v), zd = U.normInv(clampN(pVol, 1e-6, 1 - 1e-6));
    const f = MM.features(cl, N, st.spot, q.beat.v, q.T, { prev, streak }, { zd, op, v: vv }); if (!f) return null;
    // volume features use the last COMPLETE 1-minute bar (the live bar's volume is partial), as in the research data
    if (KB.MX) { const vf = KB.MX.vol({ cl, op, v: vv }, N - 1, sig); for (const id of MM.GROUPS.vflow) f[id] = vf[id] || 0; }
    const sc = MM.score(mdl, f), pUp = sc.p;
    const groups = {}; for (const pt of sc.parts) { const g = CM_GROUP[pt.id] || 'other'; groups[g] = (groups[g] || 0) + pt.c; }
    const sigm = x => 1 / (1 + Math.exp(-x));
    const gParts = Object.entries(groups).map(([g, c]) => ({ g, c, effect: g === 'vol' ? null : pUp - sigm(sc.eta - c) })).filter(x => x.g !== 'vol').sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect));
    const feats = sc.parts.filter(x => CM_GROUP[x.id] !== 'vol').map(x => ({ id: x.id, c: x.c, z: f[x.id], effect: pUp - sigm(sc.eta - x.c) })).sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect));
    // model probability at each completed minute boundary of this contract (for the smoothed rating), same features, close price at that minute
    const past = []; const eNow = Math.floor(clampN(elapsed, 0, 15));
    for (let e = 1; e <= Math.min(14, eNow); e++) { const tf = q.w0 + 60 * e, j = N - 1 - Math.round((lastT + 60 - tf) / 60); if (j < 1442 || j > N - 1) continue;
      const fe = MM.features(cl, j, cl[j], q.beat.v, q.w1 - tf, { prev, streak }, { op, v: vv }); if (!fe) continue; past.push({ e, tf, p: MM.score(MM.modelFor(coef, e), fe).p }); }
    return { pUp, pVol, zd, f, e: mdl.e, elapsed, sc, gParts, feats, prev, streak, sig, coef, past, lt: { h4: st.spot / cl[N - 240] - 1, h24: st.spot / cl[N - 1440] - 1 } };
  }
  // ---- smoothed bet rating: EMA (alpha per minute, default 0.3) of the fee-adjusted YES and NO edges over this contract's completed minutes,
  // then one live step with the current edge. Chosen in research/smooth.js: same or better tested P&L, ~57% fewer level changes, ~80% fewer side flips.
  function smoothRate(q, cm, mk, fee, coef) {
    const raw = compRate(cm.pUp, mk, fee, coef); if (raw.level == null) return { raw, level: null };
    const sm = (coef.rating9 && coef.rating9.smoothing) || { a: 0.3 }, a = sm.a, th = (coef.rating9 && coef.rating9.thresholds) || [0.02, 0.05, 0.10];
    const tk = mk.ticker || String(q.w0); if (!st.smQ || st.smQ.tk !== tk) st.smQ = { tk, q: {} };
    const nowS = Date.now() / 1000, eLive = Math.floor((nowS - q.w0) / 60);
    // remember the live quote seen right after each minute boundary (fallback when the 1-min Kalshi candle has not arrived yet)
    if (eLive >= 1 && eLive <= 14 && nowS - (q.w0 + 60 * eLive) < 20 && !st.smQ.q[eLive]) st.smQ.q[eLive] = { b: mk.yesBid, a: mk.yesAsk };
    const cmap = new Map((st.m15Candles || []).map(c => [c.t, c]));
    let sy = null, sn = null, n = 0;
    for (const pt of cm.past || []) { const c = cmap.get(pt.tf), rq = st.smQ.q[pt.e]; const b = c && c.b > 0 ? c.b : rq && rq.b, A = c && c.a > 0 ? c.a : rq && rq.a;
      if (!(b > 0 && A > 0 && A < 1 && A - b <= 0.10)) continue; const eY = pt.p - A - fee(A), na = 1 - b, eN = (1 - pt.p) - na - fee(na);
      sy = sy == null ? eY : a * eY + (1 - a) * sy; sn = sn == null ? eN : a * eN + (1 - a) * sn; n++; }
    const eY = cm.pUp - mk.yesAsk - fee(mk.yesAsk), eN = (1 - cm.pUp) - mk.noAsk - fee(mk.noAsk);
    sy = sy == null ? eY : a * eY + (1 - a) * sy; sn = sn == null ? eN : a * eN + (1 - a) * sn;
    const up = sy >= sn, edge = Math.max(sy, sn), mag = edge <= 0 ? 0 : edge <= th[0] ? 1 : edge <= th[1] ? 2 : edge <= th[2] ? 3 : 4, level = mag ? (up ? mag : -mag) : 0;
    const side = up ? 'UP' : 'DOWN', curEdge = up ? eY : eN;
    const lv = coef.rating9 ? coef.rating9.levels.find(b => b.level === level) : null;
    return { level, side, edge, curEdge, price: up ? mk.yesAsk : mk.noAsk, lv, conf: raw.conf, raw, nPts: n + 1, alpha: a };
  }
  const clampN = (x, a, b) => Math.max(a, Math.min(b, x));
  // bet rating from the fee-adjusted edge of the comprehensive model against the live Kalshi ask (levels tested on Kalshi history)
  function compRate(pUp, mk, fee, coef) {
    const conf = MM.rate(coef, pUp);
    if (!mk || !(mk.yesAsk > 0 && mk.yesAsk < 1) || !(mk.noAsk > 0 && mk.noAsk < 1)) return { level: null, conf };
    const eY = pUp - mk.yesAsk - fee(mk.yesAsk), eN = (1 - pUp) - mk.noAsk - fee(mk.noAsk), up = eY >= eN, side = up ? 'UP' : 'DOWN', edge = Math.max(eY, eN);
    const th = (coef.rating9 && coef.rating9.thresholds) || [0.02, 0.05, 0.10];
    const mag = edge <= 0 ? 0 : edge <= th[0] ? 1 : edge <= th[1] ? 2 : edge <= th[2] ? 3 : 4;
    const level = mag === 0 ? 0 : up ? mag : -mag;
    const lv = coef.rating9 ? coef.rating9.levels.find(b => b.level === level) : null;
    return { level, side, edge, price: up ? mk.yesAsk : mk.noAsk, lv, conf };
  }
  const lvlTxt = l => l == null ? 'n/a' : l > 0 ? '+' + l : l < 0 ? '−' + (-l) : '0';
  const lvlCls = l => l == null || l === 0 ? 'muted' : l > 0 ? 'green' : 'red';
  const bandTxt = (lo, hi) => lo <= -1 ? '≤ 0' : (lo * 100).toFixed(0) + '–' + (hi >= 1 ? '∞' : (hi * 100).toFixed(0)) + ' pts';
  const STAR = n => '★'.repeat(n) + '<span class="off">' + '☆'.repeat(5 - n) + '</span>';
  const RATING_WORD = ['', 'Avoid', 'Weak', 'Marginal', 'Good', 'Strong'];
  function renderDecision(q) {
    if (!q) return;
    const nowS = Date.now() / 1000, mk = q.mkt, beat = q.beat;
    $('dcTitle').innerHTML = `${U.fmtNyTime(q.w0)} → ${U.fmtNyTime(q.w1)} ET` + (mk ? ` <span class="tag">${mk.ticker}</span>` : ' <span class="tag bad">no Kalshi quote</span>');
    $('dcRule').textContent = `UP (Kalshi “Yes”) wins if the BRTI 60-second average at ${U.fmtNyTime(q.w1)} ET is at or above the BRTI 60-second average at ${U.fmtNyTime(q.w0)} ET (the price to beat). DOWN (“No”) otherwise.`;
    $('dcTime').textContent = U.fmtCountdown(q.T);
    $('dcStrike').textContent = beat ? U.usd(beat.v) : 'n/a';
    $('dcStrikeSub').innerHTML = beat ? (beat.proxy ? 'Coinbase proxy for the window-start BRTI average' : 'Kalshi target = window-start BRTI average') : 'unavailable';
    if (beat) { const d = q.Sx - beat.v; $('dcDist').innerHTML = `<span class="${d >= 0 ? 'green' : 'red'}">${U.signed(d, 2)}</span>`; $('dcDistSub').textContent = `${U.signed((q.Sx / beat.v - 1) * 100, 3)}% · spot ${U.usd(q.Sx)}${q.basis ? ' (incl. BRTI basis)' : ''}`; } else { $('dcDist').textContent = '—'; $('dcDistSub').textContent = ''; }
    const cm = compModel(q); renderComp(q, cm);
    const en = liveEnsemble(q);
    if (!en) { if (cm) { $('dcWhy').innerHTML = ''; return; } $('dcUp').textContent = '—'; $('dcDown').textContent = '—'; $('dcUpMk').textContent = beat ? 'Loading price history…' : 'Price to beat unavailable'; $('dcDownMk').textContent = ''; $('dcStars').innerHTML = '—'; $('dcRec').textContent = ''; $('dcWhy').innerHTML = ''; return; }
    const fee = p => U.takerFeePerContract(p, S.contracts, 1);
    const rate = P.rate(en.pUp, mk, fee, en.agree);
    if (!cm) { $('dcUp').textContent = Math.round(en.pUp * 100) + '%'; $('dcDown').textContent = Math.round((1 - en.pUp) * 100) + '%'; }
    const side = (name, p, ask) => { if (!mk || !(ask > 0 && ask < 1)) return '<span class="muted">no Kalshi quote</span>'; const f = fee(ask), e = p - ask - f; return `Market ${name} ask <b>${U.cents(ask)}</b> (implied ${U.pct(ask, 0)}) · fee ${U.cents(f)} · edge <b class="${e > 0 ? 'green' : 'red'}">${U.pts(e)}</b>`; };
    const oldP = cm ? cm.pUp : en.pUp; $('dcUpMk').innerHTML = side('Yes', oldP, mk && mk.yesAsk); $('dcDownMk').innerHTML = side('No', 1 - oldP, mk && mk.noAsk);
    $('dcOldSum').innerHTML = `5-signal ensemble: <b>${U.pct(en.pUp, 1)} Up</b>` + (rate && rate.rating ? ` · old rating ${rate.rating}/5${rate.side ? ' ' + rate.side : ''}` : '');
    if (cm) { /* headline rating comes from the comprehensive model (renderComp) */ }
    else if (rate && rate.rating) {
      $('dcStars').innerHTML = STAR(rate.rating) + ` <span style="font-size:20px;color:var(--text)">${rate.rating}/5</span>`;
      $('dcRec').innerHTML = rate.side ? `Bet <span class="${rate.side === 'UP' ? 'green' : 'red'}">${rate.side}</span> · ${RATING_WORD[rate.rating]}` : `<span class="muted">No bet</span> · ${RATING_WORD[rate.rating]}`;
      $('dcRatingWhy').textContent = `Best side ${rate.best.side}: edge after fee ${U.pts(rate.best.edge)}; ${Math.round(rate.agree * 100)}% of signals agree; confidence factor ${rate.fConf.toFixed(2)}. 5 needs ≥10 pts of edge with full agreement.`;
    } else { $('dcStars').innerHTML = '<span class="muted" style="font-size:18px">n/a</span>'; $('dcRec').innerHTML = '<span class="muted">No Kalshi quote: probabilities only</span>'; $('dcRatingWhy').textContent = ''; }
    const row = (a, b, c, d, cls) => `<tr><td>${a}</td><td>${b}</td><td>${c}</td><td class="${cls || ''}">${d}</td></tr>`;
    const f = en.f, zs = v => U.signed(v, 2) + 'σ';
    const rd = {
      trend: `${U.signed(f.adj, 0)}$ drift to close (${zs(f.z.trend)})`,
      ema: `spot ${U.signed(f.spot - f.ema15, 0)}$ vs EMA15 (${zs(f.z.ema)})`,
      cross: `EMA5 − EMA60 = ${U.signed(f.ema5 - f.ema60, 0)}$ (${zs(f.z.cross)})`,
      poly: f.polyC != null ? `${winLabel(P.CFG.polyWin)} ${ordLabel(P.CFG.polyDeg)}-order → ${U.usd(f.polyC, 0)} at close` : 'n/a',
      tod: `${ST.slotLabel(P.slotOf(q.w1))}: up rate shrunk to ${U.pct(en.tod.u, 1)} (n=${en.tod.n}, ${en.tod.up} up)`
    };
    let rows = row('Volatility model alone, centred on spot', `${beat ? U.signed(-(Math.log(Math.max(1e-9, beat.v) / (f.spot + en.basis))) / (f.sig * Math.sqrt(Math.max(q.T - 40, 20) / 60)), 2) + 'σ from strike' : '—'}, σ ≈ ${(f.sig * 100).toFixed(3)}%/√min (60-min realized)`, '—', U.pct(en.pSpot, 1) + ' Up');
    if (en.parts) for (const p of en.parts) { const nm = P.FEATURES.find(x => x.id === p.id).name; rows += row(nm, rd[p.id], p.beta.toFixed(3), `${p.effect >= 0 ? '+' : ''}${(p.effect * 100).toFixed(1)} pts`, p.effect > 0.002 ? 'pos' : p.effect < -0.002 ? 'neg' : ''); }
    else for (const id of ['trend']) rows += row('Price + small trend (weights still loading)', rd[id], '—', U.pct(en.pTrend, 1) + ' Up');
    rows += row('<b>Ensemble</b>', en.trained ? `ridge-logistic weights from ${en.nTrain} blocks over the last ${P.CFG.trainHours} h` : 'fallback: trend-centred vol model (weights loading)', '—', `<b>${U.pct(en.pUp, 1)} Up</b>`);
    const pm = mk ? D.marketProb(mk) : null;
    rows += row('Kalshi market (mid-implied)', mk ? `bid/ask ${U.cents(mk.yesBid)} / ${U.cents(mk.yesAsk)}` : 'unavailable', '—', pm != null ? U.pct(pm, 1) + ' Up' : '—');
    $('dcWhy').innerHTML = '<tr><th>Signal</th><th>Reading now</th><th>Learned weight</th><th>Effect on P(Up)</th></tr>' + rows;
    const c = st.ens && st.ens.check;
    if (c && c.ens && c.spot) {
      const better = c.ens.ll < c.spot.ll, d = (1 - c.ens.ll / c.spot.ll) * 100;
      const bins = c.bins.filter(b => b.n >= 8).map(b => `${Math.round(b.p * 100)}→${Math.round(b.y * 100)}%`).join(', ');
      $('dcCheck').innerHTML = `<b>Calibration check</b> (walk-forward, past 24 h, ${c.n} forecasts at 5/10/14 min before each close, weights refit every ${P.CFG.refitHours} h on earlier data only): ensemble log loss <b>${c.ens.ll.toFixed(4)}</b> / Brier <b>${c.ens.brier.toFixed(4)}</b> vs spot-centred vol model ${c.spot.ll.toFixed(4)} / ${c.spot.brier.toFixed(4)} vs coin-flip ${c.coin.ll.toFixed(4)} / ${c.coin.brier.toFixed(4)} → ensemble is <b class="${better ? 'green' : 'red'}">${better ? 'better' : 'worse'}</b> by ${Math.abs(d).toFixed(1)}% in log loss. Predicted→observed Up rate by bin: ${bins || 'n/a'}. Longer windows (7 and 30 days, run offline) show the gap shrinking to roughly zero, so treat the ensemble as “about as good as the plain volatility model”.`;
    } else $('dcCheck').textContent = st.ens && st.ens.checkBusy ? 'Running 24 h calibration check…' : 'Ensemble weights and calibration check load after ~100 h of 1-minute candles (a few seconds).';
  }


  function renderComp(q, cm) {
    const coef = KB.M15COEF, mk = q.mkt, fee = p => U.takerFeePerContract(p, S.contracts, 1);
    if (!cm) { $('cmLine').innerHTML = '<span class="muted">Comprehensive model: waiting for 25 h of 1-minute history and the price to beat…</span>'; $('cmTbl').innerHTML = ''; return; }
    const r = smoothRate(q, cm, mk, fee, coef), pick = cm.pUp >= 0.5 ? 'UP' : 'DOWN'; if (!r.conf) r.conf = r.raw.conf;
    $('dcUp').textContent = Math.round(cm.pUp * 100) + '%'; $('dcDown').textContent = Math.round((1 - cm.pUp) * 100) + '%';
    const cl = r.conf.level;
    const c9 = coef.rating9, days9 = c9 ? c9.days : coef.rating.edgeDays;
    if (r.level != null) {
      const L = r.lv, bet = r.level !== 0, proven = L && L.ci95 && L.ci95[0] > 0;
      $('dcStars').innerHTML = `<span class="lvl9 ${lvlCls(r.level)}">${lvlTxt(r.level)}</span> <span class="lvl-raw small muted" title="Instantaneous (unsmoothed) rating from this second's model probability and Kalshi ask">instant ${lvlTxt(r.raw.level)}</span>`;
      $('dcRec').innerHTML = bet ? `Bet <span class="${r.side === 'UP' ? 'green' : 'red'}">${r.side}</span> at ${U.cents(r.price)} · strength ${Math.abs(r.level)}/4${proven ? '' : ' <span class="muted small">(edge not proven)</span>'}` : `<span class="muted">No bet</span> · no positive edge after fees (best side ${r.side})`;
      $('dcRatingWhy').innerHTML = `Smoothed edge after fee on ${r.side}: <b class="${r.edge > 0 ? 'green' : 'red'}">${U.pts(r.edge)}</b> (EMA α ${r.alpha} per minute over ${r.nPts} point${r.nPts === 1 ? '' : 's'} of this contract; edge at this second ${U.pts(r.curEdge)}, instant rating ${lvlTxt(r.raw.level)}).` + (L && L.n ? ` Tested over ${days9} days of real Kalshi quotes, level <b class="${lvlCls(r.level)}">${lvlTxt(r.level)}</b> (${r.level ? r.side : 'best side ' + r.side}, ${bandTxt(L.lo, L.hi)}) returned <b class="${L.pnlPerBet > 0 ? 'green' : 'red'}">${L.pnlPerBet >= 0 ? '+' : ''}${(L.pnlPerBet * 100).toFixed(1)}¢</b>/contract (${L.n.toLocaleString()} bets, 95% CI ${(L.ci95[0] * 100).toFixed(1)} to ${(L.ci95[1] * 100).toFixed(1)}¢${proven ? ', proven' : ''}).` : '');
    } else {
      $('dcStars').innerHTML = '<span class="muted" style="font-size:18px">n/a</span>';
      $('dcRec').innerHTML = `<span class="muted">No Kalshi quote</span> · model leans <span class="${pick === 'UP' ? 'green' : 'red'}">${pick}</span>`;
      $('dcRatingWhy').textContent = 'The −4…+4 bet rating needs a live Kalshi ask (it rates the edge after fees).';
    }
    const top = cm.gParts.slice(0, 3).map(g => `${CM_GNAME[g.g].split(' (')[0]} <b class="${g.effect >= 0 ? 'green' : 'red'}">${g.effect >= 0 ? '+' : ''}${(g.effect * 100).toFixed(1)}</b>`).join(' · ');
    $('cmLine').innerHTML = `<b>Comprehensive model</b> (minute ${cm.e} of 15): <b class="${pick === 'UP' ? 'green' : 'red'}">${U.pct(Math.max(cm.pUp, 1 - cm.pUp), 1)} ${pick}</b> · confidence level ${r.conf.rating}/5 (blocks at this level were right <b>${U.pct(cl.hitRate, 1)}</b> of the time out of sample, n=${cl.n.toLocaleString()}) · volatility bands alone: ${U.pct(cm.pVol, 1)} Up · trend signals: ${top} pts`;
    const row = (a, b, c, cls) => `<tr><td>${a}</td><td>${b}</td><td class="${cls || ''}">${c}</td></tr>`;
    const zs = v => U.signed(v, 2);
    const rd = { m1: 'σ', m5: 'σ', m15: 'σ', m30: 'σ', m60: 'σ', ema15: 'σ', cross: 'σ', e60s: 'σ', pb1: 'σ', pb2: 'σ', streak: ' blocks', lin30: 'σ to close', q60: 'σ to close', upv15: ' (−1…+1)', upv60: ' (−1…+1)', vwm15: 'σ', vz15: ' log×' };
    let rows = row('Volatility bands (spot vs price to beat, 60-min realized vol)', `${zs(cm.zd)}σ from strike, vol ${(cm.sig * 100).toFixed(3)}%/√min`, `${U.pct(cm.pVol, 1)} Up`);
    for (const g of cm.gParts) {
      const fs = cm.feats.filter(x => CM_GROUP[x.id] === g.g).map(x => `${MM.FEAT_NAMES[x.id]} ${x.id === 'streak' ? U.signed(x.z, 0) : zs(x.z)}${rd[x.id] || ''}`).join(', ');
      rows += row(CM_GNAME[g.g], fs, `${g.effect >= 0 ? '+' : ''}${(g.effect * 100).toFixed(1)} pts`, g.effect > 0.002 ? 'pos' : g.effect < -0.002 ? 'neg' : '');
    }
    if (cm.lt) rows += row('<span class="muted">Longer-term trend (2 h–24 h, EMA 4 h / 24 h)</span>', `<span class="muted">4 h ${U.signed(cm.lt.h4 * 100, 2)}% · 24 h ${U.signed(cm.lt.h24 * 100, 2)}% — tested walk-forward, no out-of-sample gain, so not in the model</span>`, '<span class="muted">0 (not used)</span>');
    rows += row('<b>Comprehensive model</b>', `ridge-logistic for minute ${cm.e}, fitted on ${coef.blocks.toLocaleString()} blocks (${new Date(coef.trainFrom * 1000).toLocaleDateString()}–${new Date(coef.trainTo * 1000).toLocaleDateString()})`, `<b>${U.pct(cm.pUp, 1)} Up</b>`);
    $('cmTbl').innerHTML = '<tr><th>Signal group</th><th>Reading now</th><th>Effect on P(Up)</th></tr>' + rows;
    if ($('cmMeta')) $('cmMeta').innerHTML = modelMetaLine(coef);
    if ($('dcDiscDays') && coef.rating9) $('dcDiscDays').textContent = coef.rating9.days;
    if ($('dcDiscProven') && coef.rating9) { const pv = coef.rating9.levels.filter(L => L.ci95 && L.ci95[0] > 0); $('dcDiscProven').textContent = pv.length ? `the ${pv.map(L => lvlTxt(L.level)).join(' and ')} level${pv.length > 1 ? 's' : ''} of the smoothed rating had a 95% range of profit above zero` : 'no level of the smoothed rating had a 95% range of profit above zero'; }
  }
  // ---- model test results (static, from the walk-forward research run) ----
  function renderModelTests() {
    const c = KB.M15COEF; if (!c || st._mtDone) return; st._mtDone = true; const t = c.test, f4 = x => x.toFixed(4);
    const d0 = new Date(t.window.from * 1000).toLocaleDateString(), d1 = new Date(t.window.to * 1000).toLocaleDateString();
    let h = `<p class="small muted">Strict walk-forward: models refit every 30 days on earlier blocks only, tested on the next 30 days. Out-of-sample window ${d0} – ${d1} (${t.window.days} days, ${t.byE.all.model.n.toLocaleString()} forecasts = every 15-min block × each minute 0–14). Outcome = Coinbase BRTI proxy (agrees with Kalshi's actual result ${t.kalshi.proxyAgree}% of the time).</p>`;
    h += '<table class="tbl"><tr><th>Minute in block</th><th>Coin flip</th><th>Vol bands (current)</th><th>Vol bands recalibrated</th><th>Comprehensive</th><th>Accuracy (model)</th></tr>';
    for (const e of ['0', '1', '5', '10', '14', 'all']) { const b = t.byE[e]; h += `<tr><td>${e === 'all' ? 'All 0–14' : e}</td><td>${f4(b.coin.ll)}</td><td>${f4(b.volraw.ll)}</td><td>${f4(b.volcal.ll)}</td><td><b>${f4(b.model.ll)}</b></td><td>${b.model.acc}% <span class="muted">(vol ${b.volraw.acc}%)</span></td></tr>`; }
    h += `</table><p class="small muted">Log loss (lower is better). Gain over current vol bands: ${(t.gainCI.vsVolraw.mean * 1e3).toFixed(2)}×10⁻³ (95% CI ${(t.gainCI.vsVolraw.ci95[0] * 1e3).toFixed(2)}–${(t.gainCI.vsVolraw.ci95[1] * 1e3).toFixed(2)}); over recalibrated bands ${(t.gainCI.vsVolcal.mean * 1e3).toFixed(2)}×10⁻³ (CI ${(t.gainCI.vsVolcal.ci95[0] * 1e3).toFixed(2)}–${(t.gainCI.vsVolcal.ci95[1] * 1e3).toFixed(2)}). Real but small: about 0.1–0.2% better.</p>`;
    h += '<h4>Against Kalshi\'s own prices (last ' + c.rating.edgeDays + ' days, real 1-minute quotes)</h4><table class="tbl"><tr><th>Minute</th><th>Forecasts</th><th>Kalshi mid</th><th>Comprehensive</th><th>Vol bands</th></tr>';
    for (const e of ['1', '5', '10', '14', 'all']) { const b = t.kalshi.byE[e]; if (b) h += `<tr><td>${e === 'all' ? 'All' : e}</td><td>${b.n.toLocaleString()}</td><td><b>${f4(b.market.ll)}</b></td><td>${f4(b.model.ll)}</td><td>${f4(b.volraw.ll)}</td></tr>`; }
    h += '</table><p class="small muted">The Kalshi market price is a better forecaster than the model at every minute. Any edge comes from the minutes when the two disagree.</p>';
    const r9 = c.rating9;
    if (r9) {
      h += `<h4>Bet rating levels (−4…+4: + = bet UP, − = bet DOWN, 0 = no positive edge)${r9.smoothing ? ', smoothed' : ''} — ${r9.days} days of real Kalshi 1-minute quotes</h4>${r9.smoothing ? `<p class="small muted">Shipped rating = level from an EMA (α ${r9.smoothing.a} per minute) of the fee-adjusted YES and NO edges within the contract; each bet is still priced at that minute's actual ask.</p>` : ''}<table class="tbl"><tr><th>Rating</th><th>Side</th><th>Edge after fee</th><th>Bets</th><th>Won</th><th>Avg price</th><th>P&amp;L / contract</th><th>95% CI</th><th>Proven?</th></tr>`;
      for (const L of r9.levels) { const proven = L.ci95 && L.ci95[0] > 0; h += `<tr><td class="${lvlCls(L.level)}"><b>${lvlTxt(L.level)}</b></td><td>${L.level > 0 ? 'UP' : L.level < 0 ? 'DOWN' : '—'}</td><td>${bandTxt(L.lo, L.hi)}</td><td>${L.n.toLocaleString()}</td><td>${L.win == null ? '—' : L.win + '%'}</td><td>${L.avgPrice == null ? '—' : (L.avgPrice * 100).toFixed(1) + '¢'}</td><td class="${L.pnlPerBet > 0 ? 'green' : 'red'}">${L.pnlPerBet == null ? '—' : (L.pnlPerBet >= 0 ? '+' : '') + (L.pnlPerBet * 100).toFixed(2) + '¢'}</td><td>${L.ci95 ? (L.ci95[0] * 100).toFixed(1) + ' to ' + (L.ci95[1] * 100).toFixed(1) + '¢' : '—'}</td><td>${proven ? '<b class="green">yes</b>' : 'no'}</td></tr>`; }
      const fb = r9.firstBetMag3 && r9.firstBetMag3.all, pv = r9.levels.filter(L => L.ci95 && L.ci95[0] > 0).map(L => lvlTxt(L.level));
      h += `</table><p class="small muted">Every minute 1–14 of every contract counted (bets on one contract are correlated; CIs bootstrap by contract). 9 levels are tested at once, so a single level clearing zero at 95% can happen by chance. ${pv.length ? `Levels with a 95% range above zero: <b>${pv.join(', ')}</b>.` : 'No level has a 95% range above zero.'}${fb ? ` One bet per contract at the first minute with strength ≥ 3 (|rating| ≥ 3): ${fb.n.toLocaleString()} bets, ${fb.win}% won, ${(fb.pnlPerBet * 100).toFixed(2)}¢/contract (CI ${(fb.ci95[0] * 100).toFixed(1)} to ${(fb.ci95[1] * 100).toFixed(1)}¢).` : ''}</p>`;
      if (r9.stability && r9.raw) { const S0 = r9.stability.raw, S1 = r9.stability.smooth, c2 = x => x == null ? '—' : (x >= 0 ? '+' : '') + (x * 100).toFixed(2) + '¢', ci = x => x ? (x[0] * 100).toFixed(1) + ' to ' + (x[1] * 100).toFixed(1) + '¢' : '—', fr = r9.raw.firstBetMag3.all, fs = r9.firstBetMag3.all;
        h += `<h4>Smoothing: instantaneous vs smoothed rating (${r9.stability.contracts.toLocaleString()} contracts)</h4><table class="tbl"><tr><th></th><th>Level changes / contract</th><th>Minutes where level changed</th><th>Side flips / contract</th><th>Contracts that flip side</th><th>|rating| ≥ 3, all min</th><th>One bet / contract</th></tr>`;
        h += `<tr><td>Instantaneous (old)</td><td>${S0.changesPerContract}</td><td>${(S0.changeRate * 100).toFixed(0)}%</td><td>${S0.signFlipsPerContract}</td><td>${S0.pctContractsFlipping}%</td><td>${c2(r9.raw.strong.pnlPerBet)} <span class="muted">(${r9.raw.strong.n.toLocaleString()}, CI ${ci(r9.raw.strong.ci95)})</span></td><td>${c2(fr.pnlPerBet)} <span class="muted">(${fr.n.toLocaleString()}, CI ${ci(fr.ci95)})</span></td></tr>`;
        h += `<tr><td><b>Smoothed (shipped)</b></td><td><b>${S1.changesPerContract}</b></td><td>${(S1.changeRate * 100).toFixed(0)}%</td><td><b>${S1.signFlipsPerContract}</b></td><td>${S1.pctContractsFlipping}%</td><td>${c2(r9.strong.pnlPerBet)} <span class="muted">(${r9.strong.n.toLocaleString()}, CI ${ci(r9.strong.ci95)})</span></td><td>${c2(fs.pnlPerBet)} <span class="muted">(${fs.n.toLocaleString()}, CI ${ci(fs.ci95)})</span></td></tr></table>`;
        const rs = c.research && c.research.smoothing; if (rs && rs.diag) h += `<p class="small muted">Why it flickered: minute to minute the model probability moves ${(rs.diag.sdModelPerMin * 100).toFixed(1)} pts and the Kalshi mid ${(rs.diag.sdMidPerMin * 100).toFixed(1)} pts (correlation ${rs.diag.corr.toFixed(2)}), so the edge (their difference) moves ~${(rs.diag.sdNetEdgePerMin * 100).toFixed(1)} pts a minute — enough to cross the 2/5/10-pt level lines constantly. Both sides contribute about equally (holding either one fixed still changes the level ${(rs.diag.ifOnlyModelMoved * 100).toFixed(0)}% / ${(rs.diag.ifOnlyQuoteMoved * 100).toFixed(0)}% of the time). Smoothing the probability alone made things worse (the ask keeps moving); smoothing the edge works.</p>`;
        if (rs && rs.variants) { h += '<table class="tbl"><tr><th>Variant tested</th><th>Level changes / contract</th><th>Side flips / contract</th><th>|rating| ≥ 3 P&amp;L</th><th>One bet / contract</th></tr>'; for (const v0 of rs.variants) { const v = Object.assign({}, v0); if (r9.stability) { if (v0.name === 'Instantaneous (old)') { v.chg = r9.stability.raw.changesPerContract; v.flips = r9.stability.raw.signFlipsPerContract; v.strong = r9.raw.strong.pnlPerBet * 100; v.first = r9.raw.firstBetMag3.all.pnlPerBet * 100; } else if (v0.chosen) { v.chg = r9.stability.smooth.changesPerContract; v.flips = r9.stability.smooth.signFlipsPerContract; v.strong = r9.strong.pnlPerBet * 100; v.first = r9.firstBetMag3.all.pnlPerBet * 100; } } h += `<tr${v.chosen ? ' class="hl"' : ''}><td>${U.esc(v.name)}${v.chosen ? ' <b>(shipped)</b>' : ''}</td><td>${v.chg}</td><td>${v.flips}</td><td>${v.strong >= 0 ? '+' : ''}${v.strong.toFixed(2)}¢</td><td>${v.first >= 0 ? '+' : ''}${v.first.toFixed(2)}¢</td></tr>`; } h += '</table><p class="small muted">Same out-of-sample probabilities and Kalshi quotes for every variant. Profit differences between variants are within the noise of 39 days; stability differences are large and reliable.</p>'; }
      }
    }
    const rf = c.research && c.research.features;
    if (rf) { h += `<h4>Longer-term trend and volume features (walk-forward, ${rf.days} out-of-sample days)</h4><table class="tbl"><tr><th>Added to the model</th><th>Log-loss change ×10⁻⁴ (negative = better)</th><th>95% CI</th><th>Kept?</th></tr>`;
      for (const x of rf.rows) h += `<tr><td>${U.esc(x.name)}</td><td class="${x.d < 0 && x.ci[1] < 0 ? 'green' : ''}">${x.d >= 0 ? '+' : ''}${x.d.toFixed(2)}</td><td>${x.ci[0].toFixed(2)} to ${x.ci[1].toFixed(2)}</td><td>${x.kept ? '<b class="green">yes</b>' : 'no'}</td></tr>`;
      h += `</table><p class="small muted">${U.esc(rf.note || '')}</p>`;
      const kf = c.research.kalshiFlow; if (kf) h += `<p class="small muted"><b>Kalshi trade flow</b> (${U.esc(kf.window)}): ${U.esc(kf.note)}</p>`; }
    h += '<h4>Confidence levels (all ' + t.window.days + ' days, how often the favored side won)</h4><table class="tbl"><tr><th>Level</th><th>Model confidence</th><th>Forecasts</th><th>Share</th><th>Hit rate</th></tr>';
    const lv = c.rating.levels; lv.forEach((L, i) => { h += `<tr><td>${L.r}</td><td>${(L.min * 100).toFixed(0)}${i < lv.length - 1 ? '–' + (lv[i + 1].min * 100).toFixed(0) : '+'}%</td><td>${L.n.toLocaleString()}</td><td>${(L.share * 100).toFixed(0)}%</td><td><b>${(L.hitRate * 100).toFixed(1)}%</b></td></tr>`; });
    h += '</table><p class="small muted">Confidence tracks the hit rate closely (well calibrated), but Kalshi\'s price already reflects it: favored-side asks averaged ' + t.kalshi.byRating.map(x => `${x.r}: ${(x.avgAsk * 100).toFixed(0)}¢ vs ${(x.hit * 100).toFixed(0)}% won`).join(', ') + '.</p>';
    h += '<h4>By market type at block start (all minutes)</h4><table class="tbl"><tr><th>Type</th><th>Forecasts</th><th>Vol bands</th><th>Comprehensive</th><th>Minute-0 accuracy (model / vol)</th></tr>';
    for (const [k, v] of Object.entries(t.byType)) h += `<tr><td>${KB.R.NAME[k]}</td><td>${v.model.n.toLocaleString()}</td><td>${f4(v.volraw.ll)}</td><td>${f4(v.model.ll)}</td><td>${v.e0.acc}% / ${v.e0vol.acc}%</td></tr>`;
    h += '</table>';
    h += '<h4>Calibration (predicted → observed Up rate)</h4><p class="small">' + t.calib.filter(b => b.n).map(b => `${Math.round(b.p * 100)}→${Math.round(b.y * 100)}% <span class="muted">(${(b.n / 1000).toFixed(0)}k)</span>`).join(' · ') + '</p>';
    if (t.regimes) { const G = t.regimes.overall.global, nm = { global: 'Global (one model per minute)', type: 'Per market type', vol: 'Per volatility tercile', typevol: 'Per type × volatility' };
      h += '<h4>Regime-specific models vs global (minutes 0/1/5/10/14)</h4><table class="tbl"><tr><th>Model</th><th>Shrinkage to global</th><th>Log loss</th><th>Brier</th><th>vs global</th></tr>';
      for (const [k, v] of Object.entries(t.regimes.overall)) { const [a, l] = k.split('@'); h += `<tr><td>${nm[a]}</td><td>${l ? 'λ = ' + Number(l).toLocaleString() : '—'}</td><td>${f4(v.ll)}</td><td>${f4(v.brier)}</td><td class="${v.ll > G.ll + 1e-6 ? 'red' : ''}">${k === 'global' ? '—' : (v.ll - G.ll >= 0 ? '+' : '') + ((v.ll - G.ll) * 1e4).toFixed(1) + '×10⁻⁴'}</td></tr>`; }
      const bt = t.regimes.byType; h += '</table><table class="tbl"><tr><th>Market type</th><th>Forecasts</th><th>Global</th><th>Per type (λ=1,000)</th><th>Per vol tercile</th><th>Type × vol</th></tr>';
      for (const ty of Object.keys(bt.global)) h += `<tr><td>${KB.R.NAME[ty]}</td><td>${bt.global[ty].n.toLocaleString()}</td><td><b>${f4(bt.global[ty].ll)}</b></td><td>${f4(bt['type@1000'][ty].ll)}</td><td>${f4(bt['vol@1000'][ty].ll)}</td><td>${f4(bt['typevol@1000'][ty].ll)}</td></tr>`;
      const po = t.regimes.pooled; h += `</table><p class="small muted">Regime models were fitted in the same walk-forward and pulled toward the global model (smaller λ = more freedom). Every regime split did worse out of sample, and worse the more freedom it had, so regime differences seen in-sample did not carry forward. Elapsed minute is already handled by separate per-minute models; one pooled model with minute interactions scored ${po.pooled.toFixed(5)} vs ${po.perMinute.toFixed(5)} for the per-minute models, and averaging the two gave ${po.blend.toFixed(5)}${po.blendCI ? ` (bootstrap CI of the blend's gain ${(po.blendCI[0] * 1e4).toFixed(2)} to ${(po.blendCI[1] * 1e4).toFixed(2)}×10⁻⁴${po.blendCI[0] > 0 ? ', a small but significant gain; about 0.04% of log loss' : ', gain not significant'})` : ''}. Shipped: the global per-minute model.</p>`; }
    h += `<h4>What mattered</h4><p class="small">Kept: volatility-band distance (most of the signal), momentum 1–60 min, EMA 15 / EMA 5×60 cross / EMA 60 slope, previous blocks and streak, polynomial fits, and (since Dec 9, 2026) Coinbase volume flow — up-volume share over 15/60 min, volume-weighted 15-min momentum, 15-min volume vs the 24 h average. Mostly <b>mean reversion</b>: after a rise over the last 15–60 minutes (or an up previous block) the rest of the block leans slightly down, and vice versa. <b>Dropped</b> (no out-of-sample gain or worse): same-time-of-day up rates (7/30/90/180 d), weekday × time slot, market type, 1h/4h/24h z-scores, 2/4/12/24 h trend, EMA 4 h / 24 h slope, 24 h trend direction, volume spikes. Kalshi's public trade feed is anonymous (no trader IDs), so individual traders' winning patterns cannot be reviewed. Previous 5-signal ensemble vs this model over the last 30 days (log loss at minutes 1/5/10): ${['1', '5', '10'].map(e => `${f4(t.existing[e].existing.ll)} vs <b>${f4(t.existing[e].model.ll)}</b>`).join(', ')}.</p>`;
    const md = c.meta; if (md) h = `<p class="cm-meta" id="mtMeta">${modelMetaLine(c)}${md.notes ? ` · ${U.esc(md.notes)}` : ''}</p>` + h;
    $('mtBody').innerHTML = h;
  }

  // ---- prediction graph ----
  const PF_COLORS = ['#58a6ff', '#d2a8ff', '#e3b341', '#39d3c0', '#ff7b72', '#a5d6ff'];
  const MA_STYLE = { sma5: ['#8b949e', 'SMA 5', [2, 2]], sma15: ['#a5a5ff', 'SMA 15', [2, 2]], sma60: ['#7ee787', 'SMA 60', [2, 2]], ema5: ['#8b949e', 'EMA 5', []], ema15: ['#a5a5ff', 'EMA 15', []], ema60: ['#7ee787', 'EMA 60', []] };
  function pfFits() { const a = Array.isArray(S.pfFits) && S.pfFits.length ? S.pfFits : [{ w: 30, d: 1 }]; return a.filter(x => FIT_WINS.includes(+x.w) && x.d >= 1 && x.d <= 6).map(x => ({ w: +x.w, d: +x.d })); }
  function renderFitsUi() {
    const fits = pfFits(), key = JSON.stringify(fits) + (st.fitGrid ? st.fitGrid.at : 0); if (st._pfFitsKey === key) return; st._pfFitsKey = key;
    const box = $('pfFits');
    box.innerHTML = '<span class="muted">Polynomial fits</span>' + fits.map((f, i) => `<span class="fitrow"><span class="sw" style="background:${PF_COLORS[i % PF_COLORS.length]}"></span><select data-i="${i}" data-k="w">${FIT_WINS.map(w => `<option value="${w}" ${w === f.w ? 'selected' : ''}>last ${winLabel(w)}</option>`).join('')}</select><select data-i="${i}" data-k="d">${FIT_DEGS.map(d => `<option value="${d}" ${d === f.d ? 'selected' : ''}>${ordLabel(d)} order</option>`).join('')}</select><span class="muted">${fitMae(f.w, f.d) != null ? 'MAE ' + fitMae(f.w, f.d).toFixed(3) + '%' : ''}</span>${fits.length > 1 ? `<button data-rm="${i}">×</button>` : ''}</span>`).join('') +
      '<button id="pfAdd">+ Add fit</button><button id="pfBest">Use most accurate</button>';
    box.querySelectorAll('select').forEach(sel => sel.onchange = () => { const a = pfFits(); a[+sel.dataset.i][sel.dataset.k] = +sel.value; S.pfFits = a; S.pfFitsAuto = false; save(); st._pfFitsKey = null; tick(); });
    box.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { const a = pfFits(); a.splice(+b.dataset.rm, 1); S.pfFits = a; S.pfFitsAuto = false; save(); st._pfFitsKey = null; tick(); });
    $('pfAdd').onclick = () => { const a = pfFits(); if (a.length < 5) a.push({ w: 180, d: 3 }); S.pfFits = a; S.pfFitsAuto = false; save(); st._pfFitsKey = null; tick(); };
    $('pfBest').onclick = () => { if (st.fitGrid && st.fitGrid.best) { S.pfFits = [{ w: st.fitGrid.best.w, d: st.fitGrid.best.d }]; S.pfFitsAuto = true; save(); st._pfFitsKey = null; tick(); } };
  }
  function renderPred(q) {
    const canvas = $('pfChart'); if (!canvas || !q) return;
    renderFitsUi();
    const nowS = Date.now() / 1000, close = q.w1, hours = +S.pfHist || 3, t0 = nowS - hours * 3600, ma = S.pfMA || {};
    const all = endBarSeries(hours + 7); if (all.length < 50 || st.spot == null) { C.line(canvas, { series: [], empty: 'Waiting for Coinbase prices…' }); return; }
    const pts = all.filter(p => p[0] >= t0); pts.push([nowS, st.spot]);
    const ys = all.map(p => p[1]), xsA = all.map(p => p[0]);
    let lo = Math.min(...pts.map(p => p[1])), hi = Math.max(...pts.map(p => p[1])); const R = Math.max(hi - lo, 50), spot = st.spot;
    const series = [{ pts, color: C.COL.orange, width: 1.6, label: 'Coinbase 1-min', fill: 'rgba(247,147,26,0.06)' }];
    const legend = ['<span class="sw" style="background:#f7931a"></span> Coinbase 1-min close'];
    // rolling averages (computed over all loaded bars so they are warmed up at the left edge)
    for (const id of Object.keys(MA_STYLE)) {
      if (!ma[id]) continue; const n = +id.slice(3), isE = id.startsWith('ema'), arr = []; let e = ys[0]; const al = 2 / (n + 1);
      for (let i = 0; i < ys.length; i++) {
        let v; if (isE) { e += al * (ys[i] - e); v = e; } else { if (i < n - 1) continue; let s = 0; for (let k = i - n + 1; k <= i; k++) s += ys[k]; v = s / n; }
        if (xsA[i] >= t0 && (!isE || i >= n)) arr.push([xsA[i], v]);
      }
      const stl = MA_STYLE[id]; series.push({ pts: arr, color: stl[0], width: 1.4, dash: stl[2], label: stl[1], noTip: false });
      legend.push(`<span class="sw" style="background:${stl[0]}"></span> ${stl[1]} <span class="muted">${arr.length ? U.usd(arr[arr.length - 1][1], 0) : ''}</span>`);
    }
    // forecast: Price + small trend with 50/80% bands
    let bands = [], ylo = lo, yhi = hi; const plabels = [];
    if (S.pfTrend !== false) {
      const tr = endForecast('m15', 'trend', close);
      if (tr.v != null && isFinite(tr.sigma)) {
        series.push({ pts: [[nowS, spot], [close, tr.v]], color: '#58a6ff', width: 2.2, dash: [5, 4], label: 'Price + trend', noTip: true });
        const bb = F.bands(spot, tr.v, nowS, close, tr.sigma, 30);
        bands = [{ pts: bb.b80, color: 'rgba(88,166,255,0.10)' }, { pts: bb.b50, color: 'rgba(88,166,255,0.20)' }];
        for (const p of bb.b80) { ylo = Math.min(ylo, p[1]); yhi = Math.max(yhi, p[2]); }
        const e50 = bb.b50[bb.b50.length - 1], e80 = bb.b80[bb.b80.length - 1];
        plabels.push({ x: close, y: tr.v, text: U.usd(tr.v, 0), color: '#58a6ff' });
        legend.push(`<span class="sw" style="background:#58a6ff"></span> Price + small trend · <b>${U.usd(tr.v, 0)}</b> at close <span class="muted">(${fmtPct2((tr.v - spot) / spot * 100, true)} vs spot) · 50% ${U.usd(e50[1], 0)}–${U.usd(e50[2], 0)} · 80% ${U.usd(e80[1], 0)}–${U.usd(e80[2], 0)}</span>`);
      }
    }
    // polynomial fits (window + order chosen per fit)
    const inBand = v => v >= lo - 0.8 * R && v <= hi + 0.8 * R, allX = xsA.concat([nowS]), allY = ys.concat([spot]);
    pfFits().forEach((f, i) => {
      const col = PF_COLORS[i % PF_COLORS.length], x0 = nowS - f.w * 60; let a = 0, b = allX.length; while (a < b) { const m = (a + b) >> 1; if (allX[m] < x0) a = m + 1; else b = m; }
      const fx = allX.slice(a), fy = allY.slice(a), fit = fx.length >= f.d + 3 ? U.polyfit(fx, fy, f.d) : null; if (!fit) return;
      const histC = [], projC = [], nH = 60, nP = 30;
      for (let k = 0; k <= nH; k++) { const x = Math.max(x0, t0) + (nowS - Math.max(x0, t0)) * k / nH; histC.push([x, U.polyval(fit, x)]); }
      for (let k = 0; k <= nP; k++) { const x = nowS + (close - nowS) * k / nP, v = U.polyval(fit, x); if (inBand(v)) projC.push([x, v]); }
      const cv = U.polyval(fit, close), mae = fitMae(f.w, f.d), nm = `${winLabel(f.w)} ${ordLabel(f.d)}`;
      series.push({ pts: histC, color: col, width: 1.8, label: nm + ' fit', noTip: false });
      if (projC.length > 1) { series.push({ pts: projC, color: col, width: 2, dash: [5, 4], label: nm + ' proj', noTip: true }); for (const p of projC) { ylo = Math.min(ylo, p[1]); yhi = Math.max(yhi, p[1]); } }
      plabels.push({ x: close, y: cv, text: U.usd(cv, 0), color: col });
      legend.push(`<span class="sw" style="background:${col}"></span> ${nm} fit · <b>${U.usd(cv, 0)}</b> at close <span class="muted">(${fmtPct2((cv - spot) / spot * 100, true)} vs spot${mae != null ? `, 24 h MAE ${mae.toFixed(3)}%` : ''})${inBand(cv) ? '' : ' (off-scale)'}</span>`);
    });
    const strike = q.beat ? q.beat.v : null; if (strike != null) { ylo = Math.min(ylo, strike); yhi = Math.max(yhi, strike); legend.push(`<span class="sw" style="background:#c9d1d9"></span> Price to beat <b>${U.usd(strike, 2)}</b>`); }
    const padY = Math.max(15, (yhi - ylo) * 0.06), ymin = ylo - padY, ymax = yhi + padY;
    const xticks = []; for (let t = Math.ceil(t0 / 900) * 900; t <= close + 1; t += 900) xticks.push(t);
    const lblEvery = hours <= 2 ? 1 : hours <= 3 ? 2 : hours <= 6 ? 4 : 8, xlabels = xticks.filter(t => Math.round((t % 3600) / 900) % lblEvery === 0 || (lblEvery === 1));
    C.line(canvas, {
      series, bands, xmin: t0, xmax: close, ymin, ymax, xticks, xgrid: xticks, xlabels: xticks.filter((t, i) => i % lblEvery === 0),
      vlines: [{ x: close, color: '#8b949e', dash: [2, 3], label: `Close ${U.fmtNyTime(close)}`, align: 'right' }, { x: nowS, color: 'rgba(247,147,26,0.45)', dash: [2, 4] }].concat(q.w0 > t0 ? [{ x: q.w0, color: 'rgba(201,209,217,0.35)', dash: [2, 3], label: 'start', labelDy: 14 }] : []),
      hlines: strike != null ? [{ y: strike, color: '#c9d1d9', dash: [6, 4], label: 'Price to beat ' + U.usd(strike, 0) }] : [],
      plabels, yfmt: v => U.usd(v, 0), xfmt: (t, hover) => hover ? U.fmtNyDateTime(t) : U.fmtNyTime(t).replace(' AM', 'a').replace(' PM', 'p'), pad: { l: 28, r: 84, t: 10, b: 24 }
    });
    $('pfLegend').innerHTML = legend.map(x => `<span style="white-space:nowrap">${x}</span>`).join('');
    const g = st.fitGrid;
    if (g && g.best) {
      const top = g.rows.slice(0, 5).map(r => `${winLabel(r.w)} ${ordLabel(r.d)} <b>${r.mae.toFixed(3)}%</b>`).join(' · ');
      $('pfAcc').innerHTML = `<b>Fit accuracy</b> (last 24 h, MAE of the forecast vs the actual ending, forecasting 5/10/14 min before each of ${g.rows[0].n / 3} closes): Spot (no change) <b>${g.spot.toFixed(3)}%</b> · best fits: ${top}. ${g.spot <= g.best.mae ? '<span class="red">No polynomial beat simply using the current price;</span> the default fit is the most accurate of the 30 combinations, but treat projections as trend context, not a forecast.' : 'The default fit beats spot.'}`;
    } else $('pfAcc').textContent = 'Computing fit accuracy over the last 24 h…';
    $('pfNote').textContent = 'Each fit is a least-squares polynomial over the chosen window ending now (solid), projected dashed to the contract close. Rolling averages use 1-minute closes. “Price + small trend” = spot plus 0.4 × an EMA-weighted slope (capped at 1σ); the bands use realized 60-minute volatility scaled to the time left with the 60-second BRTI averaging effect. Fits and bands are Coinbase-based; the strike is the BRTI window-start average.';
  }

  // ---- same-time trends UI ----
  const heat = up => { if (up == null) return ''; const t = Math.max(-1, Math.min(1, (up - 50) / 20)); return t >= 0 ? `background:rgba(63,185,80,${(0.08 + 0.42 * t).toFixed(2)})` : `background:rgba(248,81,73,${(0.08 - 0.42 * t).toFixed(2)})`; };
  function drawDayBars(canvas, prev, today, live) {
    const dpr = window.devicePixelRatio || 1, w = canvas.clientWidth || 600, h = canvas.clientHeight || 200;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    const ctx = canvas.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
    const bars = prev.map(e => ({ v: e.pct, key: e.key })); if (today != null) bars.push({ v: today, key: 'today', today: true });
    if (!bars.length) { ctx.fillStyle = '#7d8590'; ctx.font = '13px system-ui'; ctx.fillText('No data for this slot yet', 12, h / 2); canvas._bars = null; return; }
    const pad = { l: 8, r: 52, t: 14, b: 22 }, vmax = Math.max(0.05, ...bars.map(b => Math.abs(b.v))) * 1.1, bw = (w - pad.l - pad.r) / bars.length;
    const Y = v => pad.t + (1 - (v + vmax) / (2 * vmax)) * (h - pad.t - pad.b), y0 = Y(0);
    ctx.font = '11px system-ui'; ctx.textBaseline = 'middle'; ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    for (const v of [-vmax, -vmax / 2, 0, vmax / 2, vmax]) { ctx.beginPath(); ctx.moveTo(pad.l, Y(v)); ctx.lineTo(w - pad.r, Y(v)); ctx.stroke(); ctx.fillStyle = '#7d8590'; ctx.fillText(v.toFixed(2) + '%', w - pad.r + 5, Y(v)); }
    bars.forEach((b, i) => {
      const x = pad.l + i * bw, y = Y(b.v); ctx.fillStyle = b.v > 0 ? '#3fb950' : b.v < 0 ? '#f85149' : '#8b949e';
      if (b.today) { ctx.globalAlpha = live ? 0.55 : 1; }
      ctx.fillRect(x + bw * 0.12, Math.min(y, y0), bw * 0.76, Math.max(1, Math.abs(y - y0))); ctx.globalAlpha = 1;
      if (b.today) { ctx.strokeStyle = '#f7931a'; ctx.lineWidth = 2; ctx.strokeRect(x + bw * 0.12, Math.min(y, y0), bw * 0.76, Math.max(1, Math.abs(y - y0))); ctx.lineWidth = 1; ctx.fillStyle = '#f7931a'; ctx.textAlign = 'center'; ctx.fillText(live ? 'today (live)' : 'today', x + bw / 2, pad.t - 5); ctx.textAlign = 'left'; }
    });
    ctx.fillStyle = '#7d8590'; ctx.textAlign = 'center'; const every = Math.max(1, Math.ceil(bars.length / Math.floor((w - 60) / 46)));
    bars.forEach((b, i) => { if (i % every === 0 && !b.today) ctx.fillText(b.key.slice(5).replace('-', '/'), pad.l + i * bw + bw / 2, h - 8); }); ctx.textAlign = 'left';
    canvas._bars = { bars, pad, bw, w };
    if (!canvas._hov) { canvas._hov = true; canvas.addEventListener('mousemove', e => { const c = canvas._bars; if (!c) return; const r = canvas.getBoundingClientRect(), i = Math.floor((e.clientX - r.left - c.pad.l) / c.bw), b = c.bars[i]; canvas.title = b ? `${b.today ? 'today' : b.key}: ${fmtPct2(b.v, true)}` : ''; }); }
  }
  let stSlotFilled = false, stScrolled = false, stLastTbl = '';
  function renderSame() {
    ensureSame();
    const sm = st.same, nowS = Date.now() / 1000, days = +S.stDays || 30, curClose = CLOSE_MARK(nowS), curSlot = ST.slotOf(curClose);
    if (!stSlotFilled) { $('stSlot').innerHTML = '<option value="auto">Current contract ending</option>' + Array.from({ length: 96 }, (_, s) => `<option value="${s}">${ST.slotLabel(s)}</option>`).join(''); stSlotFilled = true; }
    $('stDays').value = String(days); $('stSlot').value = String(S.stSlot == null ? 'auto' : S.stSlot);
    if (!sm) { $('stStatus').textContent = st.sameErr ? 'Endings not ready: ' + st.sameErr + ' (retrying…)' : 'Loading endings…'; return; }
    const stats = sameStats(), sel = (S.stSlot === 'auto' || S.stSlot == null) ? curSlot : +S.stSlot, ss = stats.slots[sel];
    const nEx = sm.counts ? sm.counts.exact : 0, nAp = sm.counts ? sm.counts.approx : 0, srcTxt = sm.src === 'server' ? 'server cache (/api/endings)' : 'browser fallback: Coinbase 15-minute candles';
    $('stStatus').innerHTML = `Data: ${srcTxt} · endings = BRTI proxy at each :00/:15/:30/:45 ET mark (OHLC4 of the 1-minute candle before the mark; ${sm.src === 'server' ? `${nEx.toLocaleString()} exact / ${nAp.toLocaleString()} from 15-minute candles (bar close), approximation direction agreement 94.5% overall, 99.7% on moves ≥ 0.10%` : 'all values use 15-minute bar closes (approximate)'}). Last ${days} ET days: <b>${stats.dates.length}</b> found${stats.dates.length < days ? ' <span class="red">(fewer than requested)</span>' : ''}${sm.building ? ' · <span class="orange">still building exact history on the server…</span>' : ''}${st.sameErr ? ` · <span class="red">${U.esc(st.sameErr)}</span>` : ''}`;
    // focus card
    const isCur = sel === curSlot, todayE = ss.today, prevMark = curClose - 900;
    let todayV = null, live = false, todayTxt;
    if (isCur) { const pp = sameMap().get(prevMark); if (st.spot != null && pp) { todayV = (st.spot - pp) / pp * 100; live = true; todayTxt = `<span class="orange">In progress</span> · ${fmtPct2(todayV, true)} so far`; } else todayTxt = 'In progress'; }
    else if (todayE) { todayV = todayE.pct; todayTxt = `${fmtPct2(todayV, true)} <span class="small muted">(${U.usd(todayE.px)})</span>`; }
    else todayTxt = '<span class="muted">not yet today</span>';
    const rk = todayV != null ? ST.rank(ss, todayV) : null, wd = ST.weekday(stats.nowKey), wdS = ss.weekday[wd];
    const upTxt = ss.n ? `${ss.up}/${ss.n} up = ${ss.upPct.toFixed(0)}%` : '—';
    $('stFocus').innerHTML = [
      stat(`${ss.label} ending · today`, `<span class="${todayV == null ? '' : todayV > 0 ? 'green' : todayV < 0 ? 'red' : ''}">${todayTxt}</span>`),
      stat(`Rank vs previous ${ss.n} days`, rk ? `${rk.rank} of ${rk.of} <span class="small muted">(${rk.pctile.toFixed(0)}th pctile)</span>` : '—'),
      stat('Up rate', ss.n ? `${upTxt} <span class="small muted">p=${ss.p.toFixed(2)}${ss.p < 0.05 ? ' *' : ''}</span>` : '—', ss.upPct > 55 ? 'green' : ss.upPct < 45 ? 'red' : ''),
      stat('Average / median', ss.n ? `${fmtPct2(ss.avg, true)} / ${fmtPct2(ss.median, true)}` : '—'),
      stat('Avg up move / avg down move', ss.n ? `<span class="green">${fmtPct2(ss.avgUp, true)}</span> / <span class="red">${fmtPct2(ss.avgDown, true)}</span>` : '—'),
      stat('Current streak', ss.streak ? `<span class="${ss.streak > 0 ? 'green' : 'red'}">${Math.abs(ss.streak)} ${ss.streak > 0 ? 'up' : 'down'}</span>` : '—'),
      stat(`Same weekday (${ST.WEEKDAYS[wd]})`, wdS.n ? `${wdS.up}/${wdS.n} up, avg ${fmtPct2(wdS.sum / wdS.n, true)}` : 'n/a')
    ].join('');
    drawDayBars($('stChart'), ss.prev, todayV, live);
    $('stChartNote').textContent = `Each bar = the % change of the ${ss.label} ending vs the previous 15-minute ending, one bar per previous day (oldest left) ${todayV != null ? '+ today (orange outline)' : ''}. * = up rate differs from 50% at p<0.05 (normal approximation).`;
    const maxn = Math.max(...ss.weekday.map(x => x.n), 0);
    $('stWd').innerHTML = `<table class="tbl" style="width:auto"><tr><th>${ss.label} by weekday</th>${ST.WEEKDAYS.map((n, i) => `<th style="${i === wd ? 'color:var(--orange)' : ''}">${n}</th>`).join('')}</tr><tr><td>Up / n</td>${ss.weekday.map((w, i) => `<td style="${i === wd ? 'background:#1f1a10;' : ''}${w.n ? heat(w.up / w.n * 100) : ''}">${w.n ? `${w.up}/${w.n}` : '—'}</td>`).join('')}</tr><tr><td>Avg %</td>${ss.weekday.map((w, i) => `<td style="${i === wd ? 'background:#1f1a10' : ''}">${w.n ? fmtPct2(w.sum / w.n, true) : '—'}</td>`).join('')}</tr></table>${maxn <= 2 ? '<div class="small muted">Per-weekday samples are tiny at this window; use 90–180 days for weekday patterns.</div>' : ''}`;
    // table
    const cols = [['slot', 'Ending (ET)'], ['n', 'n'], ['upPct', 'Up %'], ['downPct', 'Down %'], ['avg', 'Avg %'], ['median', 'Median %'], ['avgUp', 'Avg up'], ['avgDown', 'Avg down'], ['streak', 'Streak'], ['today', 'Today']];
    const sk = S.stSort || { key: 'slot', asc: true }, val = (s, k) => k === 'slot' ? s.slot : k === 'today' ? (s.today ? s.today.pct : (s.slot === curSlot && st.spot != null && sameMap().get(prevMark) ? (st.spot - sameMap().get(prevMark)) / sameMap().get(prevMark) * 100 : null)) : s[k];
    const rows = stats.slots.slice().sort((a, b) => { const x = val(a, sk.key), y = val(b, sk.key); if (x == null && y == null) return a.slot - b.slot; if (x == null) return 1; if (y == null) return -1; return (x - y) * (sk.asc ? 1 : -1) || a.slot - b.slot; });
    const f2 = x => x == null ? '—' : (x > 0 ? '+' : '') + x.toFixed(2);
    const html = '<tr>' + cols.map(([k, n]) => `<th data-k="${k}" class="${sk.key === k ? 'sorted' + (sk.asc ? ' asc' : '') : ''}">${n}</th>`).join('') + '</tr>' + rows.map(s => {
      const tv = val(s, 'today'), isC = s.slot === curSlot, isSel = s.slot === sel;
      return `<tr data-slot="${s.slot}" class="${isC ? 'cur' : ''}" style="${isSel && !isC ? 'outline:1px solid #3a4250' : ''}"><td>${s.label}${isC ? ' <span class="tag">now</span>' : ''}</td><td>${s.n}</td><td style="${heat(s.upPct)}">${s.n ? s.upPct.toFixed(0) + '%' + (s.p < 0.05 ? '*' : '') : '—'}</td><td>${s.n ? s.downPct.toFixed(0) + '%' : '—'}</td><td class="${s.avg > 0 ? 'up' : 'dn'}">${f2(s.avg)}</td><td class="${s.median > 0 ? 'up' : 'dn'}">${f2(s.median)}</td><td class="up">${f2(s.avgUp)}</td><td class="dn">${f2(s.avgDown)}</td><td class="${s.streak > 0 ? 'up' : s.streak < 0 ? 'dn' : ''}">${s.streak ? (s.streak > 0 ? '▲' : '▼') + Math.abs(s.streak) : '—'}</td><td class="${tv > 0 ? 'up' : tv < 0 ? 'dn' : ''}">${tv == null ? '' : f2(tv) + (isC ? ' live' : '')}</td></tr>`;
    }).join('');
    if (html !== stLastTbl) { $('stTable').innerHTML = html; stLastTbl = html; }
    if (!stScrolled) { const row = $('stTable').querySelector('tr.cur'), wrap = $('stTable').parentElement; if (row) { wrap.scrollTop = Math.max(0, row.offsetTop - wrap.clientHeight / 2); stScrolled = true; } }
    const nmin = Math.min(...stats.slots.map(s => s.n)), pSig = stats.slots.filter(s => s.p != null && s.p < 0.05).length;
    $('stNote').innerHTML = `<b>Reading the table:</b> “Up %” is the share of the previous ${days} days on which the ending at that time was above the ending 15 minutes earlier (the same question a KXBTC15M “up” contract asks). With n = ${stats.slots[0].n} days per slot, a slot needs about ${Math.ceil(100 * (0.5 + 1.96 * 0.5 / Math.sqrt(Math.max(1, ss.n))) - 50) } points of skew from 50% to be significant at p<0.05 on its own; ${pSig} of 96 slots are flagged * here, and about ${(96 * 0.05).toFixed(0)} would be by chance alone, so single-slot skews are weak evidence (and BTC trends in multi-day regimes, which makes days correlated). Heat: green = mostly up, red = mostly down. Streak includes today when the ending has passed. Smallest sample: n = ${nmin}. Not financial advice.`;
  }

  function renderM15New(q) { try { ensTick(); if (st.ens && st.ens.model && !st.fitGrid && !st.fitBusy && st.cLong) startFitGrid(); if (!st.fitGrid && !st.fitBusy && st.cLong && st.longFrom != null && st.longFrom < Date.now() / 1000 - 40 * 3600) startFitGrid(); renderDecision(q); renderModelTests(); renderPred(q); renderSame(); } catch (e) { console.error(e); } }

  // ---------- Stats tab: market types + same-time / weekday slot statistics ----------
  const R = KB.R, SX_DAYS = 368; // 360-day window + 7 days of market-type lookback + 1
  st.sx = null; st.sxLoading = false; st.sxErr = null; let sxKey = '';
  async function loadStats() {
    if (st.sxLoading) return; st.sxLoading = true;
    try {
      const r = await fetch(`/api/endings?days=${SX_DAYS}`, { cache: 'no-store' });
      if (!r.ok) throw new Error('server cache warming up (HTTP ' + r.status + ')');
      const j = await r.json(); const t0 = performance.now(); const L = R.labels(j.px);
      st.sx = { id: (st.sx ? st.sx.id : 0) + 1, at: Date.now(), start: j.start, last: j.last, px: j.px, ex: j.ex, counts: j.counts, status: j.status, lab: L.lab, feats: L.feats, ms: performance.now() - t0 };
      st.sxErr = null;
    } catch (e) { st.sxErr = String(e.message || e); }
    st.sxLoading = false; if (S.page === 'stats') { sxKey = ''; tick(); }
  }
  const sxStep = () => S.sxStep === 3600 ? 3600 : 900;
  const sxPct = (x, d = 0) => x == null ? '—' : (x * 100).toFixed(d) + '%';
  const sxSgn = (x, d = 2) => x == null ? '—' : (x >= 0 ? '+' : '') + x.toFixed(d);
  function sxSig(x, dir) { // adjusted-significance marker vs a 50/50 coin (B = Bonferroni, F = Benjamini-Hochberg FDR q<0.05), and vs the type's base rate
    const side = dir === 'up' ? x.up > x.n / 2 : x.down > x.n / 2;
    const a = side && x.bonf50 ? 'B' : side && x.fdr50 ? 'F' : '', b = x.bonf ? 'B' : x.fdr ? 'F' : '';
    return [a, b];
  }
  function sxRankTable(ss, dir, title, top) {
    const rows = R.rank(ss, dir, top);
    if (!rows.length) return `<div class="sx-sub">${title}</div><div class="small muted">No ${dir === 'up' ? 'rising' : 'falling'} slots with data.</div>`;
    return `<div class="sx-sub">${title}</div><table class="tbl sxrank"><tr><th>#</th><th style="text-align:left">Ending (ET)</th><th>${dir === 'up' ? 'Up' : 'Down'} %</th><th>n</th><th>95% CI (Wilson)</th><th>Avg move</th><th title="Multiple-testing-adjusted significance vs 50% / vs this type's base up rate. B = Bonferroni (p < 0.05 / number of slots), F = Benjamini-Hochberg FDR q < 0.05, — = not significant after adjustment">Adj. sig.</th></tr>${rows.map((x, i) => {
      const k = dir === 'up' ? x.up : x.down, ci = dir === 'up' ? x.ciUp : x.ciDown, [a, b] = sxSig(x, dir);
      return `<tr class="${x.low ? 'low' : ''}"><td>${i + 1}</td><td style="text-align:left">${x.label}${x.low ? '<span class="badge-low">n&lt;10</span>' : ''}</td><td class="${dir === 'up' ? 'up' : 'dn'}">${(k / x.n * 100).toFixed(0)}%</td><td>${k}/${x.n}</td><td>${sxPct(ci[0])}–${sxPct(ci[1])}</td><td class="${x.avg > 0 ? 'up' : x.avg < 0 ? 'dn' : ''}">${sxSgn(x.avg, 3)}%</td><td class="${a || b ? 'sig' : 'muted'}">${a || '—'} / ${b || '—'}</td></tr>`;
    }).join('')}</table>`;
  }
  function renderStats() {
    if (!st.sx && !st.sxLoading) loadStats();
    else if (st.sx && Date.now() - st.sx.at > 180000 && !st.sxLoading) loadStats();
    const sx = st.sx, step = sxStep(), now = Date.now() / 1000;
    // control state
    document.querySelectorAll('#sxStep button').forEach(b => b.classList.toggle('active', +b.dataset.step === step));
    if (!sx) { $('sxCur').innerHTML = `<div class="muted">${st.sxErr ? 'Stats data unavailable: ' + U.esc(st.sxErr) + ' — retrying.' : 'Loading 368 days of 15-minute endings from the server cache…'}</div>`; if (st.sxErr && !st.sxLoading) setTimeout(() => { if (S.page === 'stats') loadStats(); }, 8000); return; }
    const n = sx.lab.length, curType = sx.lab[n - 1], f = sx.feats[n - 1];
    const hourStartIdx = Math.floor(sx.last / 3600) * 3600, hIdx = (hourStartIdx - sx.start) / 900, curTypeH = sx.lab[hIdx];
    const sel = S.sxType && S.sxType !== 'auto' ? S.sxType : (curType || 'all'), selName = sel === 'all' ? 'All markets' : sel === 'sv' ? 'Steady + Variable' : R.NAME[sel];
    const days = +S.sxDays || 90, wdToday = R.weekdayOf(now), wdSel = S.sxWd == null || S.sxWd === 'today' ? wdToday : +S.sxWd;
    const nextEnd = Math.floor(now / step) * step + step, curSlot = R.slotOf(nextEnd, step);
    const key = [sx.id, step, days, sel, wdSel, curSlot, curType].join('|');
    // selects (rebuilt only when needed)
    const typeOpts = [['auto', `Auto — current: ${curType ? R.NAME[curType] : '—'}`], ['all', 'All markets'], ['sv', 'Steady + Variable combined'], ...R.TYPES.map(t => [t.id, t.name])];
    if ($('sxType').dataset.k !== (curType || '')) { $('sxType').innerHTML = typeOpts.map(([v, l]) => `<option value="${v}">${l}</option>`).join(''); $('sxType').dataset.k = curType || ''; }
    $('sxType').value = S.sxType || 'auto'; $('sxDays').value = String(days);
    if (!$('sxWd').options.length) $('sxWd').innerHTML = `<option value="today">Today (${ST.WEEKDAYS[wdToday]})</option>` + ST.WEEKDAYS.map((w, i) => `<option value="${i}">${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][i]}</option>`).join('');
    $('sxWd').value = S.sxWd == null ? 'today' : String(S.sxWd);
    if (key === sxKey) return; sxKey = key;
    // current type card
    const inp = f ? [
      ['24h move / daily vol (z24)', sxSgn(f.z24, 2) + 'σ', f.z24 > 0 ? 'green' : 'red'], ['Realized vol (24h)', `${(f.rv24 * 100).toFixed(2)}%/day · ${R.volPct(f.rv24)}th pct`, ''],
      ['3-day return', sxSgn(f.r3 * 100) + '%', f.r3 > 0 ? 'green' : 'red'], ['7-day return', sxSgn(f.r7 * 100) + '%', f.r7 > 0 ? 'green' : 'red'],
      ['From 7d high', `−${(f.pull * 100).toFixed(2)}% (run-up into it +${(f.runup * 100).toFixed(1)}%)`, ''], ['Off 7d low', `+${(f.bounce * 100).toFixed(2)}% (drop into it −${(f.drop * 100).toFixed(1)}%)`, ''],
      ['vs 24h EMA', `${f.aboveEma ? 'above' : 'below'} · EMA ${f.emaSlope > 0 ? 'rising' : 'falling'}`, f.aboveEma ? 'green' : 'red']] : [];
    $('sxCur').innerHTML = `<div><div class="small muted">Current market type <span class="tag">auto-detected at ${U.fmtNyTime(sx.last)} ET</span></div><div class="type" style="color:${R.COLOR[curType] || 'var(--text)'}">${curType ? R.NAME[curType] : '—'}</div><div class="small muted">${step === 3600 ? `Current hourly block (started ${U.fmtNyTime(hourStartIdx)} ET): ${curTypeH ? R.NAME[curTypeH] : '—'}. ` : ''}Stats below use: <b>${selName}</b>${S.sxType && S.sxType !== 'auto' ? ' (manual override)' : ' (auto)'}.</div></div><div class="inputs">${inp.map(([l, v, c]) => stat(l, v, c)).join('')}</div>`;
    // data status
    const stt = sx.status || {}, building = stt.building || (stt.approxDays || 0) + 0.5 < SX_DAYS;
    const exPct = sx.counts.total ? sx.counts.exact / sx.counts.total * 100 : 0;
    $('sxStatus').innerHTML = `Data: server cache /api/endings · ${sx.counts.exact.toLocaleString()} exact 1-minute OHLC4 endings + ${sx.counts.approx.toLocaleString()} 15-minute-candle approximations (${exPct.toFixed(0)}% exact; approximation agrees on direction 94.5% overall, 99.7% on moves ≥ 0.10%) over ${(stt.approxDays || 0).toFixed(0)} days.` + (building || (stt.exactDays || 0) + 0.5 < SX_DAYS ? ` <span class="orange">Still building: ${(stt.approxDays || 0).toFixed(0)} of ${SX_DAYS} days loaded, exact 1-minute endings for the newest ${(stt.exactDays || 0).toFixed(0)} days so far (the 360-day view fills in over ~10 minutes after a server restart).</span>` : '') + (days + 7 > (stt.approxDays || 0) ? ` <span class="orange">The ${days}-day window needs ${days + 7} days of history; only ${(stt.approxDays || 0).toFixed(0)} are loaded, so older blocks are missing.</span>` : '');
    // blocks and statistics
    const bl = R.blocks(sx, sx.lab, step, days, sel, sx.last), all = R.slotStats(bl, step), wdS = R.slotStats(bl, step, wdSel), wdT = wdSel === wdToday ? wdS : R.slotStats(bl, step, wdToday);
    const blAll = R.blocks(sx, sx.lab, step, days, 'all', sx.last), mix = {}; for (const b of blAll) mix[b.type] = (mix[b.type] || 0) + 1;
    const wdName = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][wdSel], unit = step === 3600 ? 'hourly' : '15-min';
    $('sxMix').innerHTML = `<div class="small muted" style="margin-top:6px">Market-type mix of all ${blAll.length.toLocaleString()} ${unit} blocks in the last ${days} day${days > 1 ? 's' : ''} (type at block start):</div><div class="sx-mix">${R.TYPES.map(t => mix[t.id] ? `<span title="${t.name} ${(mix[t.id] / blAll.length * 100).toFixed(1)}%" style="width:${mix[t.id] / blAll.length * 100}%;background:${t.color}"></span>` : '').join('')}</div><div class="sx-mixlg">${R.TYPES.map(t => `<span><i style="background:${t.color}"></i>${t.name} ${blAll.length ? ((mix[t.id] || 0) / blAll.length * 100).toFixed(0) : 0}%</span>`).join('')}</div>`;
    // summary
    const topU = R.rank(all, 'up', 1)[0], topD = R.rank(all, 'down', 1)[0], topW = R.rank(wdS, 'up', 1)[0];
    const anySig = all.slots.some(x => x.bonf50 || x.fdr50 || x.bonf || x.fdr);
    const one = (x, d) => x ? `<b>${x.label}</b> (${d === 'up' ? x.up : x.down} of ${x.n} ${unit === 'hourly' ? 'hours' : 'blocks'} ${d}, ${((d === 'up' ? x.up : x.down) / x.n * 100).toFixed(0)}%, 95% CI ${sxPct((d === 'up' ? x.ciUp : x.ciDown)[0])}–${sxPct((d === 'up' ? x.ciUp : x.ciDown)[1])})` : '—';
    $('sxSummary').innerHTML = !bl.length ? `No ${selName} ${unit} blocks in the last ${days} day${days > 1 ? 's' : ''}. Pick a longer window or another market type.` :
      `${sel === 'all' ? 'Across <b>all market types</b>' : `In <b>${selName}</b> markets`} over <b>${days} day${days > 1 ? 's' : ''}</b> (${bl.length.toLocaleString()} ${unit} blocks, overall up rate ${(all.base * 100).toFixed(1)}%), the most reliable up slot is ${one(topU, 'up')} and the most reliable down slot is ${one(topD, 'down')}. On ${wdName}s the best up slot is ${one(topW, 'up')}. ${anySig ? '<span class="orange">Some slots survive the multiple-testing adjustment (see Adj. sig.).</span>' : `<span class="muted">None of the ${all.tests} slots survives the multiple-testing adjustment, so these look like chance-level skews.</span>`}`;
    const top = step === 3600 ? 5 : 8;
    $('sxRiseWd').innerHTML = sxRankTable(wdS, 'up', `${wdName}s (${wdS.N} blocks)`, top);
    $('sxRiseAll').innerHTML = sxRankTable(all, 'up', `All weekdays (${all.N} blocks)`, top);
    $('sxFallWd').innerHTML = sxRankTable(wdS, 'down', `${wdName}s (${wdS.N} blocks)`, top);
    $('sxFallAll').innerHTML = sxRankTable(all, 'down', `All weekdays (${all.N} blocks)`, top);
    // weekday-vs-all table
    $('sxTblTitle').innerHTML = `Today's weekday (${ST.WEEKDAYS[wdToday]}) vs all days, by ending time <span class="small muted">${selName} · ${days} d · ${unit}</span>`;
    const cell = x => x.n ? `<td style="${heat(x.upPct)}">${x.upPct.toFixed(0)}%</td><td>${x.n}${x.low ? '<span class="badge-low">n&lt;10</span>' : ''}</td><td class="${x.avg > 0 ? 'up' : x.avg < 0 ? 'dn' : ''}">${sxSgn(x.avg, 3)}%</td>` : '<td>—</td><td>0</td><td>—</td>';
    $('sxTable').innerHTML = `<thead><tr><th>Ending (ET)</th><th>${ST.WEEKDAYS[wdToday]} up %</th><th>n</th><th>${ST.WEEKDAYS[wdToday]} avg</th><th>All days up %</th><th>n</th><th>All avg</th><th>Diff (pts)</th><th title="Adjusted significance of the all-days up rate vs 50% / vs the type's base rate">Adj. sig.</th></tr></thead><tbody>${all.slots.map((x, i) => {
      const w = wdT.slots[i], isC = i === curSlot, [a, b] = sxSig(x, x.up >= x.down ? 'up' : 'down');
      return `<tr class="${isC ? 'cur' : ''}"><td>${x.label}${isC ? ' <span class="tag">next close</span>' : ''}</td>${cell(w)}${cell(x)}<td class="${w.n && x.n ? (w.upPct - x.upPct > 0 ? 'up' : 'dn') : ''}">${w.n && x.n ? sxSgn(w.upPct - x.upPct, 0) : '—'}</td><td class="sig" style="color:var(--orange)">${a || b ? `${a || '—'} / ${b || '—'}` : ''}</td></tr>`;
    }).join('')}</tbody>`;
    { const tr = $('sxTable').querySelector('tr.cur'), wrap = $('sxTable').parentElement; if (tr && wrap) wrap.scrollTop = Math.max(0, tr.offsetTop - 140); }
    $('sxNote').innerHTML = `<b>Up</b> = the block's ending (BRTI proxy: OHLC4 of the 1-minute candle before the mark) is above the previous ${unit} ending; a block counts toward a market type if that was the type at the block's <b>start</b>, using only data available then. Weekday = ET weekday of the ending. With ${all.tests} slots tested, about ${Math.round(all.tests * 0.05)} would look "significant" at p&lt;0.05 by chance alone, so the <b>Adj. sig.</b> column only marks slots that survive Bonferroni (<b>B</b>, p &lt; 0.05/${all.tests}) or Benjamini-Hochberg FDR (<b>F</b>, q &lt; 0.05), first against 50/50 and then against this type's own up rate (${(all.base * 100).toFixed(1)}%). Exact two-sided binomial tests. <span class="badge-low">n&lt;10</span> = low sample; treat as anecdote. Consecutive days share regimes and news, so samples are not fully independent and even adjusted results overstate certainty. Not financial advice.`;
    const T = R.T, cf = T.calib.freq;
    $('sxHow').innerHTML = `<p>Every 15-minute mark gets a type computed <b>only from endings at or before that mark</b> (checked: truncating or scrambling all later data leaves every sampled label unchanged). A block's type is the type at its start. Rules, checked in this order:</p><ol>
      <li><b>Large-rise correction</b> — the rise into the trailing-7-day high (from the lowest point before it inside those 7 days) is at least <b>+${(T.RUN * 100).toFixed(2)}%</b> (the top 10% of such rises), and price is now at least <b>${(T.PULL * 100).toFixed(1)}%</b> below that high but has given back no more than <b>${(T.RETRACE * 100).toFixed(0)}%</b> of the rise.</li>
      <li><b>Declining correction</b> — mirror image: a drop into the trailing-7-day low of at least <b>−${(T.DROP * 100).toFixed(2)}%</b> (bottom 10%), now bounced at least ${(T.PULL * 100).toFixed(1)}% off the low and recovered no more than ${(T.RETRACE * 100).toFixed(0)}% of the drop. (If both apply, the more recent extreme wins.)</li>
      <li><b>Rising</b> — z24 &gt; <b>+${T.Z}</b> (24-hour log return ÷ trailing 7-day realized daily volatility), price above its 24-hour EMA, and the EMA rising over the last hour.</li>
      <li><b>Declining</b> — z24 &lt; <b>−${T.Z}</b>, price below a falling 24-hour EMA.</li>
      <li><b>Steady</b> / <b>Variable (choppy)</b> — everything else, split by 24-hour realized volatility below / above <b>${(T.VOL * 100).toFixed(2)}%/day</b> (the 51st percentile).</li></ol>
      <p>Thresholds were set by percentile over ${T.calib.days} days of Coinbase BTC-USD 15-minute endings (to ${T.calib.to}, ${T.calib.marks.toLocaleString()} marks) and then frozen. Calibration frequencies: Steady ${cf.steady}%, Variable ${cf.variable}%, Rising ${cf.rising}%, Declining ${cf.declining}%, Large-rise correction ${cf.lrc}%, Declining correction ${cf.dc}%. Thresholds chosen on the same history they describe are in-sample; frequencies will drift as new data arrives.</p>`;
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
      else if (p === 'm15') { renderM15(); renderM15New(compute15()); } else if (p === 'endings') renderEnd(); else if (p === 'trends') renderTrends(c); else if (p === 'stats') renderStats(); else if (p === 'hourend' && KB.HE) KB.HE.render(); else if (p === 'tools') { renderWhatIf(c); }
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
    // Stats tab controls
    $('sxDays').onchange = e => { S.sxDays = +e.target.value; save(); sxKey = ''; tick(); };
    $('sxType').onchange = e => { S.sxType = e.target.value; save(); sxKey = ''; tick(); };
    $('sxWd').onchange = e => { S.sxWd = e.target.value; save(); sxKey = ''; tick(); };
    document.querySelectorAll('#sxStep button').forEach(b => b.onclick = () => { S.sxStep = +b.dataset.step; save(); sxKey = ''; tick(); });
    // global hover-tooltip toggle (hidden by default)
    $('tipToggle').checked = !!S.showTooltip; KB.C.showTooltip = !!S.showTooltip;
    $('tipToggle').onchange = e => { S.showTooltip = e.target.checked; KB.C.showTooltip = S.showTooltip; save(); document.querySelectorAll('.chart-tip').forEach(t => t.style.display = 'none'); };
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
    // 15-min page controls
    $('stDays').onchange = e => { S.stDays = +e.target.value; save(); stLastTbl = ''; st._sameStats = null; loadSame(true); tick(); };
    $('stSlot').onchange = e => { S.stSlot = e.target.value; save(); tick(); };
    $('stTable').onclick = e => {
      const th = e.target.closest('th'); if (th) { const k = th.dataset.k, cur = S.stSort || { key: 'slot', asc: true }; S.stSort = { key: k, asc: cur.key === k ? !cur.asc : (k === 'slot' || k === 'downPct' ? true : false) }; save(); stLastTbl = ''; tick(); return; }
      const tr = e.target.closest('tr[data-slot]'); if (tr) { S.stSlot = tr.dataset.slot; save(); tick(); }
    };
    $('pfHist').value = String(S.pfHist || 3); $('pfHist').onchange = e => { S.pfHist = +e.target.value; save(); tick(); };
    document.querySelectorAll('#pfMA [data-ma]').forEach(i => { i.checked = !!(S.pfMA || {})[i.dataset.ma]; i.onchange = () => { S.pfMA = Object.assign({}, S.pfMA, { [i.dataset.ma]: i.checked }); save(); tick(); }; });
    $('pfTrend').checked = S.pfTrend !== false; $('pfTrend').onchange = e => { S.pfTrend = e.target.checked; save(); tick(); };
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
