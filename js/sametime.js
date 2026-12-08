/* KalshiBTC — same-time-of-day statistics for 15-minute endings (pure functions).
   px: Map markTs -> ending price (BRTI proxy). A "slot" is the ET time of day of the ending (0..95 = 12:00 AM .. 11:45 PM). */
(function (KB) {
  const U = KB.U; const ST = {};
  ST.slotLabel = slot => { const h = Math.floor(slot / 4), m = (slot % 4) * 15, ap = h < 12 ? 'AM' : 'PM', h12 = h % 12 === 0 ? 12 : h % 12; return `${h12}:${String(m).padStart(2, '0')} ${ap}`; };
  const slotOf = ts => { const q = U.nyParts(ts); return q.h * 4 + Math.floor(q.mi / 15); };
  const dateKey = ts => { const q = U.nyParts(ts); return `${q.y}-${String(q.mo).padStart(2, '0')}-${String(q.d).padStart(2, '0')}`; };
  const weekday = key => { const [y, m, d] = key.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); }; // 0 = Sunday
  ST.dateKey = dateKey; ST.slotOf = slotOf; ST.weekday = weekday;
  ST.WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const median = a => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
  const mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : null;
  // two-sided p-value of "up count" against a fair coin (normal approximation with continuity correction)
  ST.pBinom = function (up, n) { if (n < 1) return null; const z = (Math.abs(up - n / 2) - 0.5) / (Math.sqrt(n) / 2); return z <= 0 ? 1 : 2 * (1 - U.normCdf(z)); };
  // days: number of previous ET days to use. Returns {slots[96], dates, nowKey}
  ST.compute = function (px, days, nowTs) {
    const marks = [...px.keys()].sort((a, b) => a - b), nowKey = dateKey(nowTs), per = Array.from({ length: 96 }, () => []);
    const allDates = new Set();
    for (let i = 1; i < marks.length; i++) {
      const m = marks[i]; if (m - marks[i - 1] !== 900) continue; const a = px.get(m - 900), b = px.get(m); if (!a || !b) continue;
      const key = dateKey(m); per[slotOf(m)].push({ key, ts: m, pct: (b - a) / a * 100, px: b, prev: a }); allDates.add(key);
    }
    const prevDates = [...allDates].filter(k => k < nowKey).sort().slice(-days), keep = new Set(prevDates);
    const slots = per.map((arr, slot) => {
      const prev = arr.filter(e => keep.has(e.key)).sort((x, y) => x.ts - y.ts), today = arr.find(e => e.key === nowKey) || null;
      const pcts = prev.map(e => e.pct), ups = pcts.filter(x => x > 0), downs = pcts.filter(x => x < 0), n = pcts.length;
      let streak = 0, dir = 0; const seq = prev.map(e => e.pct); if (today) seq.push(today.pct);
      for (let i = seq.length - 1; i >= 0; i--) { const d = seq[i] > 0 ? 1 : seq[i] < 0 ? -1 : 0; if (!d) break; if (!dir) dir = d; if (d !== dir) break; streak++; }
      const wd = Array.from({ length: 7 }, () => ({ n: 0, up: 0, sum: 0 }));
      for (const e of prev) { const w = wd[weekday(e.key)]; w.n++; if (e.pct > 0) w.up++; w.sum += e.pct; }
      return { slot, label: ST.slotLabel(slot), prev, today, n, up: ups.length, down: downs.length, flat: n - ups.length - downs.length,
        upPct: n ? ups.length / n * 100 : null, downPct: n ? downs.length / n * 100 : null, avg: mean(pcts), median: median(pcts),
        avgUp: mean(ups), avgDown: mean(downs), streak: streak * dir, p: ST.pBinom(ups.length, n), weekday: wd };
    });
    return { slots, dates: prevDates, nowKey };
  };
  // rank / percentile of value v against a slot's previous-day changes (rank 1 = highest)
  ST.rank = function (slotStats, v) {
    const p = slotStats.prev.map(e => e.pct), n = p.length; if (!n || v == null) return null;
    const hi = p.filter(x => x > v).length, eq = p.filter(x => x === v).length, lo = p.filter(x => x < v).length;
    return { rank: hi + 1, of: n + 1, pctile: (lo + 0.5 * eq) / n * 100 };
  };
  KB.ST = ST;
})(window.KB);
