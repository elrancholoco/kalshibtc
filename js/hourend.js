/* KalshiBTC — Hour-End Trends page (#hourend): up/down odds in the last 15/10/5/2/1 minutes of each hour (ET),
   for a chosen weekday vs the average of all days, with weekend / US-federal-holiday filters on the average. Data: js/hourend-data.js */
(function (KB) {
  const $ = id => document.getElementById(id);
  const WINS = [15, 10, 5, 2, 1], WDN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const WDS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const st = { wd: null, hour: null, win: 15, exWknd: false, exHol: false, bound: false, recs: null, hol: null };
  const pad2 = n => String(n).padStart(2, '0');
  const iso = (y, m, d) => `${y}-${pad2(m)}-${pad2(d)}`;
  const dow = s => new Date(s + 'T12:00:00Z').getUTCDay();
  const addDays = (s, k) => { const d = new Date(s + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + k); return d.toISOString().slice(0, 10); };
  const nthDow = (y, m, wd, n) => { const f = dow(iso(y, m, 1)); return 1 + (wd - f + 7) % 7 + 7 * (n - 1); };
  const lastDow = (y, m, wd) => { const last = new Date(Date.UTC(y, m, 0)).getUTCDate(); const l = dow(iso(y, m, last)); return last - (l - wd + 7) % 7; };
  // US federal holidays (OPM): actual date + observed weekday when it falls on Sat (Friday before) or Sun (Monday after)
  function holidays(y) {
    const H = [[iso(y, 1, 1), "New Year's Day"], [iso(y, 1, nthDow(y, 1, 1, 3)), 'MLK Jr. Day'], [iso(y, 2, nthDow(y, 2, 1, 3)), "Presidents' Day"],
      [iso(y, 5, lastDow(y, 5, 1)), 'Memorial Day'], [iso(y, 6, 19), 'Juneteenth'], [iso(y, 7, 4), 'Independence Day'], [iso(y, 9, nthDow(y, 9, 1, 1)), 'Labor Day'],
      [iso(y, 10, nthDow(y, 10, 1, 2)), 'Columbus Day'], [iso(y, 11, 11), 'Veterans Day'], [iso(y, 11, nthDow(y, 11, 4, 4)), 'Thanksgiving'], [iso(y, 12, 25), 'Christmas']];
    const out = [];
    for (const [d, name] of H) { out.push([d, name]); const w = dow(d); if (w === 6) out.push([addDays(d, -1), name + ' (observed)']); else if (w === 0) out.push([addDays(d, 1), name + ' (observed)']); }
    return out;
  }
  function parse() {
    if (st.recs) return st.recs;
    const D = KB.HOUREND; if (!D) return null;
    st.hol = new Map();
    const years = new Set(); D.days.forEach(d => years.add(+d[0].slice(0, 4))); years.add(Math.min(...years) - 1); years.add(Math.max(...years) + 1);
    for (const y of years) for (const [d, n] of holidays(y)) if (!st.hol.has(d)) st.hol.set(d, n);
    st.recs = D.days.map(([date, oc, mv]) => {
      const O = oc.split(','), M = mv.split(',');
      const slots = O.map((s, h) => { if (s === '-----') return []; const os = s.split('+'), ms = M[h].split('+');
        return os.map((o, k) => ({ o, m: ms[k].split('.').map(v => v === '' ? null : +v / 10) })); });
      const w = dow(date);
      return { date, wd: w, weekend: w === 0 || w === 6, holiday: st.hol.get(date) || null, slots };
    });
    return st.recs;
  }
  // aggregate: list of records, hour h (or null = all hours), window index wi -> {n, up, mean, days}
  function agg(recs, h, wi) {
    let n = 0, up = 0, sum = 0, nm = 0; const days = new Set();
    for (const r of recs) { const hs = h == null ? [...Array(24).keys()] : [h]; let used = false;
      for (const hh of hs) for (const e of r.slots[hh]) { const c = e.o[wi]; if (c !== 'U' && c !== 'D') continue; n++; if (c === 'U') up++; if (e.m[wi] != null) { sum += e.m[wi]; nm++; } used = true; }
      if (used) days.add(r.date); }
    return { n, up, p: n ? up / n : null, mean: nm ? sum / nm : null, days: days.size };
  }
  const pctS = p => p == null ? '—' : (p * 100).toFixed(1) + '%';
  const usdS = x => x == null ? '—' : (x >= 0 ? '+' : '−') + '$' + Math.abs(x).toFixed(x != null && Math.abs(x) < 10 ? 1 : 0);
  const hourLbl = h => `${pad2(h)}:00`;
  const hourName = h => { const a = (h + 23) % 24; const f = x => `${((x + 11) % 12) + 1} ${x < 12 ? 'AM' : 'PM'}`; return `${hourLbl(h)} ET close (${f(a)}–${f(h)})`; };
  function ci(p, n) { if (!n) return null; const z = 1.96, d = 1 + z * z / n, c = (p + z * z / (2 * n)) / d, hw = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d; return [c - hw, c + hw]; }

  // grouped bars diverging from 50%: two series per category
  function drawBars(canvas, cats, s1, s2, names) {
    const dpr = window.devicePixelRatio || 1, w = canvas.clientWidth || 320, h = canvas.clientHeight || 260;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
    const pad = { l: 6, r: 40, t: 12, b: 24 };
    const vals = [...s1, ...s2].filter(v => v != null).map(v => v * 100);
    let lo = Math.min(45, ...vals), hi = Math.max(55, ...vals); const m = (hi - lo) * 0.12; lo -= m; hi += m;
    lo = Math.max(0, Math.floor(lo / 5) * 5); hi = Math.min(100, Math.ceil(hi / 5) * 5);
    const Y = v => pad.t + (1 - (v - lo) / (hi - lo)) * (h - pad.t - pad.b);
    ctx.font = '11px system-ui'; ctx.textBaseline = 'middle';
    const step = hi - lo > 40 ? 10 : 5;
    for (let v = lo; v <= hi; v += step) { ctx.strokeStyle = v === 50 ? 'rgba(255,255,255,0.35)' : 'rgba(255,255,255,0.06)'; ctx.beginPath(); ctx.moveTo(pad.l, Y(v)); ctx.lineTo(w - pad.r, Y(v)); ctx.stroke(); ctx.fillStyle = '#7d8590'; ctx.fillText(v + '%', w - pad.r + 5, Y(v)); }
    const cw = (w - pad.l - pad.r) / cats.length, bw = Math.min(cw * 0.38, 26);
    const every = Math.ceil(cats.length / Math.max(1, Math.floor((w - 50) / 34)));
    cats.forEach((c, i) => {
      const cx = pad.l + i * cw + cw / 2;
      [[s1[i], cx - bw - 1, null], [s2[i], cx + 1, null]].forEach(([v, x, _], k) => {
        if (v == null) return; const p = v * 100, up = p >= 50;
        ctx.fillStyle = k === 0 ? (up ? '#f7931a' : '#b86a0c') : (up ? '#58a6ff' : '#2f5f99');
        const y0 = Y(50), y1 = Y(p); ctx.fillRect(x, Math.min(y0, y1), bw, Math.max(1, Math.abs(y1 - y0)));
        if (cats.length <= 6 && cw > 50) { ctx.fillStyle = '#c9d1d9'; ctx.textAlign = 'center'; ctx.font = '10px system-ui'; ctx.fillText(p.toFixed(0) + '%', x + bw / 2, up ? y1 - 7 : y1 + 8); ctx.font = '11px system-ui'; }
      });
      if (i % every === 0) { ctx.fillStyle = '#7d8590'; ctx.textAlign = 'center'; ctx.fillText(c, cx, h - 11); ctx.textAlign = 'left'; }
    });
    ctx.fillStyle = '#c9d1d9'; ctx.textAlign = 'left'; ctx.font = '10px system-ui'; ctx.fillText('P(Up) · bars above the 50% line = tends Up, below = tends Down', pad.l + 2, pad.t - 4 > 6 ? pad.t - 4 : 8);
  }

  function init() {
    if (st.bound || !$('heWd')) return; st.bound = true;
    const now = Math.floor(Date.now() / 1000), p = KB.U.nyParts(now);
    const today = iso(p.y, p.mo, p.d);
    st.wd = dow(today); st.hour = (p.h + 1) % 24; // next ET closing hour
    $('heWd').innerHTML = [1, 2, 3, 4, 5, 6, 0].map(w => `<button data-wd="${w}">${WDS[w]}</button>`).join('');
    $('heHour').innerHTML = [...Array(24).keys()].map(h => `<option value="${h}">${hourName(h)}</option>`).join('') + '<option value="all">All 24 hours</option>';
    $('heHour').value = String(st.hour);
    $('heWin').innerHTML = WINS.map(x => `<option value="${x}">Last ${x} min</option>`).join('');
    $('heWd').onclick = e => { const b = e.target.closest('button'); if (!b) return; st.wd = +b.dataset.wd; render(); };
    $('heHour').onchange = e => { st.hour = e.target.value === 'all' ? null : +e.target.value; render(); };
    $('heWin').onchange = e => { st.win = +e.target.value; render(); };
    $('heWin2').innerHTML = WINS.map(x => `<option value="${x}">Last ${x} min</option>`).join('');
    $('heWin2').onchange = e => { st.win = +e.target.value; render(); };
    $('heWknd').onchange = e => { st.exWknd = e.target.value === 'ex'; render(); };
    $('heHol').onchange = e => { st.exHol = e.target.value === 'ex'; render(); };
    window.addEventListener('resize', () => { if ($('page-hourend').classList.contains('active')) render(); });
  }

  function render() {
    init(); const recs = parse(); if (!recs || !$('heWd')) { if ($('heInfo')) $('heInfo').textContent = 'Hour-end data not loaded.'; return; }
    document.querySelectorAll('#heWd button').forEach(b => b.classList.toggle('active', +b.dataset.wd === st.wd));
    const wdRecs = recs.filter(r => r.wd === st.wd);
    const avgRecs = recs.filter(r => !(st.exWknd && r.weekend) && !(st.exHol && r.holiday));
    const wkDays = recs.filter(r => r.weekend).length, holDays = recs.filter(r => r.holiday), holWk = holDays.filter(r => r.weekend).length;
    const exDays = recs.length - avgRecs.length;
    const meta = KB.HOUREND.meta, wdName = WDN[st.wd], allSel = st.hour == null;
    const hTxt = allSel ? 'all 24 hours' : `the ${hourLbl(st.hour)} ET close`;
    // filter summary
    const holList = holDays.map(r => `${new Date(r.date + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' })} ${r.holiday}`);
    $('heFilterInfo').innerHTML = `<b>All-days average uses ${avgRecs.length} of ${recs.length} days</b>` +
      (exDays ? ` · ${exDays} excluded` : ' · nothing excluded') +
      ` · weekends in data: ${wkDays} days (${st.exWknd ? 'excluded' : 'included'})` +
      ` · US federal holidays in data: ${holDays.length} days${holWk ? ` (${holWk} on a weekend)` : ''} (${st.exHol ? 'excluded' : 'included'})` +
      `<details class="he-hol"><summary class="small">Holiday dates in the data</summary><div class="small muted">${holList.join(' · ')}</div></details>`;
    // headline cards
    const wi0 = allSel ? WINS.indexOf(st.win) : 0;
    const cardFor = (wi, h) => { const a = agg(wdRecs, h, wi), b = agg(avgRecs, h, wi); const ca = ci(a.p, a.n);
      const side = p => p == null ? '' : p > 0.5 ? 'up' : p < 0.5 ? 'down' : '';
      
      return `<div class="he-card"><div class="he-card-h">Last ${WINS[wi]} min</div>
        <div class="he-row"><span class="he-k"><i class="sw" style="background:#f7931a"></i>${WDS[st.wd]}</span><span class="he-p ${side(a.p)}">P(Up) ${pctS(a.p)}</span></div>
        <div class="he-sub">P(Down) ${a.p == null ? '—' : pctS(1 - a.p)} · n=${a.n}</div>
        <div class="he-row"><span class="he-k"><i class="sw" style="background:#58a6ff"></i>All days</span><span class="he-p ${side(b.p)}">P(Up) ${pctS(b.p)}</span></div>
        <div class="he-sub">P(Down) ${b.p == null ? '—' : pctS(1 - b.p)} · n=${b.n}</div></div>`; };
    if (!allSel) {
      $('heCardsTitle').innerHTML = `${wdName} vs all-days average · ${hourName(st.hour)}`;
      $('heCards').innerHTML = WINS.map((_, wi) => cardFor(wi, st.hour)).join('');
      $('heChartTitle').innerHTML = `P(Up) into the ${hourLbl(st.hour)} ET close <span class="tag">${wdName} vs all days</span>`;
      drawBars($('heChart'), WINS.map(x => x + 'm'), WINS.map((_, wi) => agg(wdRecs, st.hour, wi).p), WINS.map((_, wi) => agg(avgRecs, st.hour, wi).p));
      $('heChartSub').textContent = 'X-axis: window before the close (last 15, 10, 5, 2, 1 minutes).';
    } else {
      $('heCardsTitle').innerHTML = `${wdName} vs all-days average · all 24 hours pooled · last ${st.win} min`;
      $('heCards').innerHTML = cardFor(wi0, null);
      $('heChartTitle').innerHTML = `P(Up) in the last ${st.win} min of each hour <span class="tag">${wdName} vs all days · all 24 hours</span>`;
      drawBars($('heChart'), [...Array(24).keys()].map(h => pad2(h)), [...Array(24).keys()].map(h => agg(wdRecs, h, wi0).p), [...Array(24).keys()].map(h => agg(avgRecs, h, wi0).p));
      $('heChartSub').textContent = 'X-axis: ET closing hour (00–23).';
    }
    $('heLegend').innerHTML = `<span><i class="sw" style="background:#f7931a"></i>${wdName}</span><span><i class="sw" style="background:#58a6ff"></i>All-days average (${avgRecs.length} days)</span><span class="muted">darker shade = below 50%</span>`;
    $('heWinWrap').style.display = allSel ? '' : 'none'; $('heWin').value = String(st.win); $('heWin2').value = String(st.win);
    // selected-hour table
    const tbl = (h) => {
      const rows = WINS.map((W, wi) => { const a = agg(wdRecs, h, wi), b = agg(avgRecs, h, wi);
        const cls = x => x.p == null ? '' : x.p > 0.5 ? 'chg-up' : x.p < 0.5 ? 'chg-down' : '';
        return `<tr><td>Last ${W} min</td><td class="${cls(a)}">${pctS(a.p)}</td><td>${a.p == null ? '—' : pctS(1 - a.p)}</td><td>${a.n}</td><td>${usdS(a.mean)}</td>` +
          `<td class="${cls(b)} he-sep">${pctS(b.p)}</td><td>${b.p == null ? '—' : pctS(1 - b.p)}</td><td>${b.n}</td><td>${usdS(b.mean)}</td></tr>`; }).join('');
      return `<table class="tbl he-tbl"><thead><tr><th rowspan="2">Window</th><th colspan="4" class="he-grp he-wd">${wdName}</th><th colspan="4" class="he-grp he-all he-sep">All days</th></tr>` +
        `<tr><th>P(Up)</th><th>P(Down)</th><th>n</th><th>Avg move</th><th class="he-sep">P(Up)</th><th>P(Down)</th><th>n</th><th>Avg move</th></tr></thead><tbody>${rows}</tbody></table>`;
    };
    $('heSelTitle').innerHTML = allSel ? `Probabilities · all 24 hours pooled` : `Probabilities · ${hourName(st.hour)}`;
    $('heSelTable').innerHTML = tbl(allSel ? null : st.hour);
    // 24-hour breakdown
    const wi = WINS.indexOf(st.win);
    $('heAllTitle').innerHTML = `All 24 hours · last ${st.win} min before each close`;
    $('heAllTable').innerHTML = `<table class="tbl he-tbl"><thead><tr><th rowspan="2">Close (ET)</th><th colspan="4" class="he-grp he-wd">${wdName}</th><th colspan="4" class="he-grp he-all he-sep">All days</th></tr>` +
      `<tr><th>P(Up)</th><th>P(Down)</th><th>n</th><th>Avg move</th><th class="he-sep">P(Up)</th><th>P(Down)</th><th>n</th><th>Avg move</th></tr></thead><tbody>` +
      [...Array(24).keys()].map(h => { const a = agg(wdRecs, h, wi), b = agg(avgRecs, h, wi); const cls = x => x.p == null ? '' : x.p > 0.5 ? 'chg-up' : x.p < 0.5 ? 'chg-down' : '';
        return `<tr class="${h === st.hour ? 'cur' : ''}" data-h="${h}"><td>${hourLbl(h)}</td><td class="${cls(a)}">${pctS(a.p)}</td><td>${a.p == null ? '—' : pctS(1 - a.p)}</td><td>${a.n}</td><td>${usdS(a.mean)}</td>` +
          `<td class="${cls(b)} he-sep">${pctS(b.p)}</td><td>${b.p == null ? '—' : pctS(1 - b.p)}</td><td>${b.n}</td><td>${usdS(b.mean)}</td></tr>`; }).join('') + '</tbody></table>';
    $('heAllTable').querySelectorAll('tr[data-h]').forEach(tr => tr.onclick = () => { st.hour = +tr.dataset.h; $('heHour').value = String(st.hour); render(); window.scrollTo({ top: 0, behavior: 'smooth' }); });
    const f = s => new Date(s + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
    $('heNote').innerHTML = `<b>Definition.</b> Same settlement proxy as the Endings page: the price at a mark is the OHLC4 (average of open, high, low, close) of the Coinbase 1-minute BTC-USD candle that starts 60 s before the mark, a stand-in for the CF BRTI 60-second average Kalshi settles on. ` +
      `For an hour closing at T, “last W min” compares the price at T with the price at T − W (e.g. last 15 min = :45 → close, last 1 min = :59 → close). <b>Up</b> = close at or above the start price (unchanged counts as Up, ${meta.ties} window outcomes were exactly unchanged); <b>Down</b> = close below. ` +
      `Hours are labelled by their ET closing time and dated by the ET date of that close (the 00:00 close belongs to the new day). ` +
      `<b>Data:</b> ${meta.hours.toLocaleString()} hours over ${meta.days} ET days, ${f(meta.from)} – ${f(meta.to)} (first and last days partial, through the 11:00 ET close on ${f(meta.to)}). ` +
      `n = number of hours counted. Avg move = mean $ change over the window. With about 52 samples per weekday-hour, differences of a few points from 50% are within normal noise.`;
  }
  KB.HE = { render, init, state: st };
})(window.KB);
