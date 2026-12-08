/* KalshiBTC — tiny canvas chart helpers (no external libraries) */
(function (KB) {
  const C = { showTooltip: false }; // global 'Show tooltip' setting (app.js sets it from localStorage)
  const COL = { grid: 'rgba(255,255,255,0.06)', axis: '#7d8590', text: '#c9d1d9', orange: '#f7931a' };
  C.COL = COL;
  function setup(canvas) {
    const dpr = window.devicePixelRatio || 1; const w = canvas.clientWidth || canvas.parentElement.clientWidth || 300; const h = canvas.clientHeight || 220;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    const ctx = canvas.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
    return { ctx, w, h };
  }
  function niceTicks(lo, hi, n) {
    const span = hi - lo || 1; const step0 = span / n; const mag = Math.pow(10, Math.floor(Math.log10(step0)));
    const step = [1, 2, 2.5, 5, 10].map(x => x * mag).find(s => s >= step0) || step0;
    const out = []; for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(v); return out;
  }
  // opts: {series:[{pts:[[x,y]], color, width, dash, fill, dots, label}], hlines:[{y,color,label,dash}], vlines:[{x,color,label}],
  //        bands:[{pts:[[x,lo,hi]], color}], xfmt, yfmt, ymin, ymax, xmin, xmax, empty, hover:true, areaAbove:{y,colorUp,colorDown}}
  C.line = function (canvas, o) {
    const { ctx, w, h } = setup(canvas); const pad = Object.assign({ l: 8, r: 64, t: 10, b: 22 }, o.pad || {});
    const all = []; (o.series || []).forEach(s => s.pts.forEach(p => all.push(p)));
    (o.bands || []).forEach(b => b.pts.forEach(p => { all.push([p[0], p[1]]); all.push([p[0], p[2]]); }));
    if (!all.length) { ctx.fillStyle = COL.axis; ctx.font = '13px system-ui'; ctx.fillText(o.empty || 'No data', 12, h / 2); canvas._chart = null; return; }
    let xmin = o.xmin ?? Math.min(...all.map(p => p[0])), xmax = o.xmax ?? Math.max(...all.map(p => p[0]));
    let ymin = o.ymin ?? Math.min(...all.map(p => p[1])), ymax = o.ymax ?? Math.max(...all.map(p => p[1]));
    (o.hlines || []).forEach(l => { if (o.ymin == null && l.fit !== false) { ymin = Math.min(ymin, l.y); ymax = Math.max(ymax, l.y); } });
    if (o.ymin == null) { const padY = (ymax - ymin) * 0.08 || Math.abs(ymax) * 0.001 || 1; ymin -= padY; ymax += padY; }
    if (xmax === xmin) xmax = xmin + 1;
    const X = x => pad.l + (x - xmin) / (xmax - xmin) * (w - pad.l - pad.r), Y = y => pad.t + (1 - (y - ymin) / (ymax - ymin)) * (h - pad.t - pad.b);
    ctx.font = '11px system-ui'; ctx.textBaseline = 'middle';
    const ygrid = o.ygrid || o.yticks || niceTicks(ymin, ymax, 5);
    const ylabels = o.ylabels || o.yticks || ygrid;
    const ylabelSet = new Set(ylabels);
    for (const v of ygrid) {
      ctx.strokeStyle = ylabelSet.has(v) ? COL.grid : 'rgba(255,255,255,0.035)';
      ctx.beginPath(); ctx.moveTo(pad.l, Y(v)); ctx.lineTo(w - pad.r, Y(v)); ctx.stroke();
    }
    for (const v of ylabels) { if (v < ymin - 1e-9 || v > ymax + 1e-9) continue; ctx.fillStyle = COL.axis; ctx.fillText(o.yfmt ? o.yfmt(v) : v, w - pad.r + 6, Y(v)); }
    ctx.textAlign = 'center';
    const xt = o.xticks || niceTicks(xmin, xmax, Math.max(2, Math.floor((w - 80) / 90)));
    const xgrid = o.xgrid || (o.xgrid === false ? [] : (o.xticks ? o.xticks : []));
    for (const v of xgrid) { if (v < xmin || v > xmax) continue; ctx.strokeStyle = 'rgba(255,255,255,0.04)'; ctx.beginPath(); ctx.moveTo(X(v), pad.t); ctx.lineTo(X(v), h - pad.b); ctx.stroke(); }
    const xlabels = o.xlabels || xt;
    for (const v of xlabels) { if (v < xmin || v > xmax) continue; ctx.fillStyle = COL.axis; ctx.fillText(o.xfmt ? o.xfmt(v) : v, X(v), h - 10); }
    ctx.textAlign = 'left';
    for (const b of (o.bands || [])) { if (!b.pts.length) continue; ctx.fillStyle = b.color; ctx.beginPath(); b.pts.forEach((p, i) => i ? ctx.lineTo(X(p[0]), Y(p[2])) : ctx.moveTo(X(p[0]), Y(p[2]))); for (let i = b.pts.length - 1; i >= 0; i--) ctx.lineTo(X(b.pts[i][0]), Y(b.pts[i][1])); ctx.closePath(); ctx.fill(); }
    for (const s of (o.series || [])) {
      if (!s.pts.length) continue;
      if (s.fill) { ctx.fillStyle = s.fill; ctx.beginPath(); ctx.moveTo(X(s.pts[0][0]), Y(ymin)); s.pts.forEach(p => ctx.lineTo(X(p[0]), Y(p[1]))); ctx.lineTo(X(s.pts[s.pts.length - 1][0]), Y(ymin)); ctx.closePath(); ctx.fill(); }
      if (s.dots) { ctx.fillStyle = s.color; s.pts.forEach(p => { ctx.beginPath(); ctx.arc(X(p[0]), Y(p[1]), s.r || 3, 0, 7); ctx.fill(); }); continue; }
      ctx.strokeStyle = s.color; ctx.lineWidth = s.width || 1.6; ctx.setLineDash(s.dash || []); ctx.beginPath();
      s.pts.forEach((p, i) => i ? ctx.lineTo(X(p[0]), Y(p[1])) : ctx.moveTo(X(p[0]), Y(p[1]))); ctx.stroke(); ctx.setLineDash([]);
    }
    for (const l of (o.hlines || [])) { if (l.y < ymin || l.y > ymax) continue; ctx.strokeStyle = l.color || COL.axis; ctx.setLineDash(l.dash || [4, 4]); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(pad.l, Y(l.y)); ctx.lineTo(w - pad.r, Y(l.y)); ctx.stroke(); ctx.setLineDash([]); if (l.label) { ctx.fillStyle = l.color || COL.axis; ctx.fillText(l.label, pad.l + 4, Y(l.y) - 8); } }
    for (const l of (o.vlines || [])) { ctx.strokeStyle = l.color || COL.axis; ctx.setLineDash(l.dash || [3, 3]); ctx.beginPath(); ctx.moveTo(X(l.x), pad.t); ctx.lineTo(X(l.x), h - pad.b); ctx.stroke(); ctx.setLineDash([]); if (l.label) { ctx.fillStyle = l.color || COL.axis; if (l.align === 'right') { ctx.textAlign = 'right'; ctx.fillText(l.label, X(l.x) - 4, pad.t + 8 + (l.labelDy || 0)); ctx.textAlign = 'left'; } else ctx.fillText(l.label, X(l.x) + 4, pad.t + 8 + (l.labelDy || 0)); } }
    // o.plabels: [{x, y, text, color}] value labels drawn right of the plot's right edge region (stacked so they do not overlap)
    if (o.plabels && o.plabels.length) {
      const L = o.plabels.filter(l => l.y >= ymin && l.y <= ymax).map(l => ({ l, py: Y(l.y), ty: Y(l.y) })).sort((a, b) => a.py - b.py);
      for (let i = 1; i < L.length; i++) if (L[i].ty - L[i - 1].ty < 13) L[i].ty = L[i - 1].ty + 13;
      ctx.font = '600 11px system-ui'; ctx.textAlign = 'left';
      for (const e of L) {
        ctx.fillStyle = e.l.color; ctx.beginPath(); ctx.arc(X(e.l.x), e.py, 3.5, 0, 7); ctx.fill();
        ctx.fillText(e.l.text, X(e.l.x) + 7, e.ty);
      }
      ctx.font = '11px system-ui';
    }
    canvas._chart = { o, X, Y, xmin, xmax, ymin, ymax, pad, w, h };
    if (o.hover !== false && !canvas._hoverBound) bindHover(canvas);
  };
  function bindHover(canvas) {
    canvas._hoverBound = true;
    let tip = canvas.parentElement.querySelector('.chart-tip');
    if (!tip) { tip = document.createElement('div'); tip.className = 'chart-tip'; canvas.parentElement.appendChild(tip); }
    let cross = canvas.parentElement.querySelector('.chart-cross');
    if (!cross) { cross = document.createElement('div'); cross.className = 'chart-cross'; canvas.parentElement.appendChild(cross); }
    const move = e => {
      const ch = canvas._chart; if (!ch) return; const r = canvas.getBoundingClientRect(); const px = (e.touches ? e.touches[0].clientX : e.clientX) - r.left;
      // vertical hover line (kept even when the tooltip box is hidden)
      const inPlot = px >= ch.pad.l && px <= ch.w - ch.pad.r;
      cross.style.display = inPlot ? 'block' : 'none'; cross.style.left = px + 'px';
      cross.style.top = ch.pad.t + 'px'; cross.style.height = (ch.h - ch.pad.t - ch.pad.b) + 'px';
      if (!C.showTooltip) { tip.style.display = 'none'; return; }
      const x = ch.xmin + (px - ch.pad.l) / (ch.w - ch.pad.l - ch.pad.r) * (ch.xmax - ch.xmin);
      const lines = [];
      for (const s of ch.o.series || []) { if (!s.pts.length || s.noTip) continue; let best = s.pts[0]; for (const p of s.pts) if (Math.abs(p[0] - x) < Math.abs(best[0] - x)) best = p; lines.push(`<span style="color:${s.color}">●</span> ${s.label || ''} ${ch.o.yfmt ? ch.o.yfmt(best[1], true) : best[1].toFixed(2)}`); }
      if (!lines.length) return;
      tip.innerHTML = `<div class="muted">${ch.o.xfmt ? ch.o.xfmt(x, true) : x.toFixed(0)}</div>` + lines.join('<br>');
      tip.style.display = 'block'; tip.style.left = Math.min(px + 12, ch.w - 170) + 'px'; tip.style.top = '8px';
    };
    canvas.addEventListener('mousemove', move); canvas.addEventListener('touchmove', move, { passive: true });
    canvas.addEventListener('mouseleave', () => { tip.style.display = 'none'; cross.style.display = 'none'; });
    canvas.addEventListener('touchend', () => { tip.style.display = 'none'; cross.style.display = 'none'; });
  }
  // bars: {bars:[{x(label), y, color, y2?, marker?}], ymin, ymax, yfmt, labelEvery, hlines}
  C.bars = function (canvas, o) {
    const { ctx, w, h } = setup(canvas); const pad = { l: 8, r: 52, t: 10, b: 26 };
    const bars = o.bars || []; if (!bars.length) { ctx.fillStyle = COL.axis; ctx.font = '13px system-ui'; ctx.fillText(o.empty || 'No data', 12, h / 2); return; }
    const vals = bars.flatMap(b => [b.y, b.marker, b.marker2].filter(v => v != null && isFinite(v)));
    const ymin = o.ymin ?? Math.min(0, ...vals), ymax = o.ymax ?? (Math.max(...vals) * 1.1 || 1);
    const Y = y => pad.t + (1 - (y - ymin) / (ymax - ymin)) * (h - pad.t - pad.b); const bw = (w - pad.l - pad.r) / bars.length;
    ctx.font = '11px system-ui'; ctx.textBaseline = 'middle';
    for (const v of niceTicks(ymin, ymax, 4)) { ctx.strokeStyle = COL.grid; ctx.beginPath(); ctx.moveTo(pad.l, Y(v)); ctx.lineTo(w - pad.r, Y(v)); ctx.stroke(); ctx.fillStyle = COL.axis; ctx.fillText(o.yfmt ? o.yfmt(v) : v, w - pad.r + 6, Y(v)); }
    bars.forEach((b, i) => {
      const x = pad.l + i * bw; if (b.y != null && isFinite(b.y)) { ctx.fillStyle = b.color || COL.orange; const y0 = Y(Math.max(ymin, 0)), y1 = Y(b.y); ctx.fillRect(x + bw * 0.15, Math.min(y0, y1), bw * 0.7, Math.abs(y1 - y0) || 1); }
      if (b.marker2 != null && isFinite(b.marker2)) { ctx.fillStyle = '#3fb950'; ctx.beginPath(); ctx.arc(x + bw / 2, Y(b.marker2), 4, 0, 7); ctx.fill(); }
      if (b.marker != null && isFinite(b.marker)) { ctx.strokeStyle = '#58a6ff'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.moveTo(x + bw * 0.05, Y(b.marker)); ctx.lineTo(x + bw * 0.95, Y(b.marker)); ctx.stroke(); ctx.lineWidth = 1; }
      const every = o.labelEvery || Math.ceil(bars.length / Math.max(1, Math.floor((w - 60) / 46)));
      if (i % every === 0) { ctx.fillStyle = COL.axis; ctx.textAlign = 'center'; ctx.fillText(b.x, x + bw / 2, h - 12); ctx.textAlign = 'left'; }
    });
    for (const l of (o.hlines || [])) { ctx.strokeStyle = l.color || COL.axis; ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.moveTo(pad.l, Y(l.y)); ctx.lineTo(w - pad.r, Y(l.y)); ctx.stroke(); ctx.setLineDash([]); }
  };
  KB.C = C;
})(window.KB);
