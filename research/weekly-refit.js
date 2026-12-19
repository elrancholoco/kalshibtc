#!/usr/bin/env node
// Weekly check / refit of the comprehensive 15-min model.  Usage:  node research/weekly-refit.js [--skip-fetch]
// Data lives in $KB_DATA (default /workspace/kalshibtc-model): m1.json (Coinbase 1-min), kalshi.json (settled KXBTC15M + 1-min quotes).
// Steps: 1) pull new Coinbase 1-min candles and new settled Kalshi KXBTC15M contracts (incremental)
//        2) rebuild the feature rows; walk-forward test (expanding window, 30-day refits) of the shipped feature set
//        3) held-out comparison: shipped coefficients vs a challenger fitted on blocks before the shipped model's trainedThrough,
//           scored only on later blocks (out-of-sample for the shipped model)
//        4) re-test the 9-level (-4..+4) bet rating on all available Kalshi quotes; re-run the regime (market type / volatility) comparison
//        5) replace the coefficients in js/m15coef.js only if the challenger is at least as accurate on the held-out blocks
//           (log loss and Brier both <= shipped, and fresh data exists); otherwise keep them. lastChecked and the test tables are
//           always refreshed. Writes research/weekly-report-latest.md. Does not commit or deploy.
const fs = require('fs'), path = require('path'), vm = require('vm'), { spawnSync } = require('child_process'); const { KB } = require('./lib');
const REPO = path.join(__dirname, '..'), DATA = process.env.KB_DATA || '/workspace/kalshibtc-model', COEF = path.join(REPO, 'js', 'm15coef.js');
const REPORT = path.join(__dirname, 'weekly-report-latest.md'), SKIP_FETCH = process.argv.includes('--skip-fetch');
const t0 = Date.now(), log = []; const say = s => { console.log(s); log.push(s); };
function run(script, args = [], env = {}) { const t = Date.now(); const r = spawnSync(process.execPath, [path.join(__dirname, script), ...args], { cwd: DATA, env: { ...process.env, ...env }, encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status !== 0) { console.error(r.stdout, r.stderr); throw new Error(script + ' failed'); } say(`  ${script} ${args.join(' ')} ok (${((Date.now() - t) / 1000).toFixed(0)} s)`); return r.stdout; }
const loadCoef = () => { const c = {}; vm.runInNewContext(fs.readFileSync(COEF, "utf8"), { KB: c }); return c.M15COEF; };
const dET = ts => new Date(typeof ts === 'number' ? ts * 1000 : ts).toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric' });
const f5 = x => x == null ? '—' : x.toFixed(5), c2 = x => (x >= 0 ? '+' : '') + (x * 100).toFixed(2) + '¢';

(async () => {
  const shipped = loadCoef(); const prevMeta = shipped.meta || {}; const today = new Date().toISOString();
  say(`Weekly refit started ${today}; shipped model updated ${dET(prevMeta.modelUpdated || shipped.fitted)}, trained through ${dET(prevMeta.trainedThrough || shipped.trainTo)}`);
  if (!SKIP_FETCH) { run('fetch1m.js', ['370']); run('fetchKalshi.js'); }
  run('build.js');
  // refresh the Hour-End Trends page data (js/hourend-data.js) from the same 1-minute candles; failure does not stop the model check
  try { say(run('hourend-build.js').trim()); } catch (e) { say('  hourend-build.js failed (ignored): ' + e.message); }
  run('evaluate.js', [], { ONLY_SEL: '1', SEL: 'volx,mom,ema,prev,poly,vflow', LAMBDA: '3000' }); fs.copyFileSync(DATA + '/oos.json', DATA + '/oos_sel_3000.json');
  // research studies: Kalshi trade flow (if Kalshi volume/OI or trades data exist) and the feature/smoothing summary
  if (fs.existsSync(DATA + '/flow.js') || fs.existsSync(path.join(__dirname, 'flow.js'))) { try { run('flow.js'); } catch (e) { say('  flow.js failed (ignored): ' + e.message); } }
  try { run('summarize.js'); } catch (e) { say('  summarize.js failed (ignored): ' + e.message); }
  run('existing.js', ['30']); run('report.js'); run('edge.js'); run('edge9.js'); run('regimes.js'); run('pooled.js'); run('holdout.js');
  const R = JSON.parse(fs.readFileSync(DATA + '/results.json')), EG = JSON.parse(fs.readFileSync(DATA + '/edge.json'), E9 = JSON.parse(fs.readFileSync(DATA + '/edge9.json'))), RG = JSON.parse(fs.readFileSync(DATA + '/regimes.json')), PO = JSON.parse(fs.readFileSync(DATA + '/pooled.json')), H = JSON.parse(fs.readFileSync(DATA + '/holdout.json'));
  const { meta } = JSON.parse(fs.readFileSync(DATA + '/rows.json')); const dataTo = Math.max(...meta.C.slice(-50));

  // ---- decision ----
  const newBetter = H.challenger.ll <= H.shipped.ll && H.challenger.brier <= H.shipped.brier;
  const specChanged = shipped.features.join(',') !== KB.MM.SEL.join(',');
  const MIN_FRESH = +(process.env.MIN_FRESH_DAYS || 3);
  const replace = (newBetter && H.freshDays >= MIN_FRESH) || specChanged;
  let reason;
  if (specChanged) reason = 'the feature set changed (volume-flow features added and chosen by the walk-forward test) → coefficients replaced by a refit on all data';
  else if (replace) reason = 'challenger at least as accurate on the held-out blocks (log loss and Brier) → coefficients replaced by a refit on all data';
  else if (H.freshDays < MIN_FRESH) reason = `only ${H.freshDays} days of blocks after the shipped model's trainedThrough (need at least ${MIN_FRESH}) — the held-out window mostly overlaps the shipped model's own training data, which favours the shipped coefficients, so no fair test yet → coefficients kept`;
  else reason = 'challenger worse on the held-out blocks → coefficients kept';

  // ---- regimes ----
  const G = RG.overall.global; const regimeWins = Object.entries(RG.overall).filter(([k, v]) => k !== 'global' && v.ll < G.ll - 1e-6).map(([k]) => k);
  // ---- rating: proven levels ----
  const lvlTxt = l => l > 0 ? '+' + l : l < 0 ? '−' + (-l) : '0';
  const proven = E9.levels.filter(b => b.ci95 && b.ci95[0] > 0).map(b => lvlTxt(b.level));

  // ---- assemble new coefficient file ----
  const r5 = x => +x.toFixed(5);
  const regimes = { overall: Object.fromEntries(Object.entries(RG.overall).map(([k, v]) => [k, { ll: r5(v.ll), brier: r5(v.brier), n: v.n }])), byType: Object.fromEntries(Object.entries(RG.byType).filter(([k]) => ['global', 'type@1000', 'vol@1000', 'typevol@1000', 'type@10000'].includes(k)).map(([k, v]) => [k, Object.fromEntries(Object.entries(v).map(([t, x]) => [t, { ll: r5(x.ll), n: x.n }]))])), pooled: { pooled: r5(PO.pooled), perMinute: r5(PO.perMinute), blend: PO.blend != null ? r5(PO.blend) : undefined, blendCI: PO.blendCI, n: PO.n } };
  const out = JSON.parse(JSON.stringify(shipped));
  try { out.research = JSON.parse(fs.readFileSync(DATA + '/research.json')); } catch (e) { }
  out.test = { window: R.window, byE: R.byE, gainCI: R.gainCI, byType: R.byType, calib: R.calib, existing: R.existing, kalshi: { proxyAgree: R.kalshi.proxyAgree, byE: R.kalshi.byE, byRating: R.kalshi.byRating }, regimes, firstBet: { '0.02': EG['firstBet>0.02'], '0.05': EG['firstBet>0.05'], '0.1': EG['firstBet>0.1'] },
    holdout: { testFrom: H.testFrom, testDays: H.testDays, freshDays: H.freshDays, overlap: H.overlap, shipped: H.shipped, challenger: H.challenger, gainCI: H.gainNewVsShipped } };
  out.rating9 = { thresholds: E9.thresholds, smoothing: E9.smoothing, levels: E9.levels, firstBetMag3: E9.firstBetMag3, strong: E9.strong, raw: E9.raw, stability: E9.stability, days: E9.days, from: E9.from, to: E9.to };
  out.rating = { edge: EG.buckets.map(b => ({ r: b.r, lo: b.lo, hi: b.hi, n: b.n, markets: b.markets, win: b.win, avgPrice: b.avgPrice, pnlPerBet: b.pnlPerBet, roi: b.roi, ci95: b.ci95 })), edgeDays: EG.days, edgeFrom: EG.from, edgeTo: EG.to, levels: R.rating.map(L => ({ r: L.r, min: L.min, n: L.n, hitRate: L.hitRate, conf: L.conf, share: L.share })) };
  if (replace) {
    // refit per-minute models on all data (same method as research/final.js)
    const { KB, fit } = require('./lib'); const MM = KB.MM; const SEL = MM.SEL, cols = SEL.map(id => Float64Array.from(JSON.parse(fs.readFileSync(DATA + '/rows.json')).cols[id])), y = Uint8Array.from(meta.up);
    out.models = []; for (let e = 0; e <= 14; e++) { const idx = []; for (let i = 0; i < meta.C.length; i++) if (meta.e[i] === e) idx.push(i); const m = fit(cols, y, idx, 3000, [0]); out.models.push({ e, ids: SEL, b0: +m.b0.toFixed(5), beta: m.beta.map(x => +x.toFixed(5)), mu: m.mu.map(x => +x.toFixed(5)), sd: m.sd.map(x => +x.toFixed(5)), n: idx.length }); }
    out.features = SEL; if (specChanged) out.dropped = [...new Set([...(out.dropped || []), 'long-term trend 2-24h', 'volume level/spike'])];
    out.fitted = today; out.trainFrom = meta.C[0]; out.trainTo = dataTo; out.blocks = new Set(meta.C).size;
  }
  const a = R.byE.all;
  const headline = `walk-forward log loss ${a.model.ll.toFixed(4)} vs volatility bands ${a.volraw.ll.toFixed(4)}` + (R.kalshi.byE.all ? `, Kalshi mid ${R.kalshi.byE.all.market.ll.toFixed(4)}` : '');
  out.meta = { modelUpdated: replace ? today : (prevMeta.modelUpdated || shipped.fitted), trainedThrough: replace ? dataTo : (prevMeta.trainedThrough || shipped.trainTo), lastChecked: today, headline,
    notes: replace ? 'coefficients refit by the weekly check' : 'weekly check: coefficients unchanged', ratingProven: proven, regimeWins };
  fs.writeFileSync(COEF, '/* Generated by research/final.js / research/weekly-refit.js — comprehensive 15-min model coefficients and walk-forward test results. Do not edit by hand. */\n(typeof window !== "undefined" ? window.KB : globalThis.KB).M15COEF = ' + JSON.stringify(out) + ';\n');

  // ---- markdown report ----
  const L = [];
  L.push(`# Weekly 15-min model check — ${dET(today)}`, '');
  L.push(`- **Model changed:** ${replace ? 'YES — coefficients replaced' : 'no — shipped coefficients kept'}. ${reason}.`);
  L.push(`- Model last updated: ${dET(out.meta.modelUpdated)} · data through (trained through): ${dET(out.meta.trainedThrough)} · last checked: ${dET(out.meta.lastChecked)}`);
  L.push(`- Newest block in the data: ${dET(dataTo)}; blocks after the shipped model's trainedThrough: ${H.freshDays} days.`, '');
  if (proven.length) L.push(`- Caution: ${E9.levels.length} rating levels were tested, so one level clearing zero at 95% can happen by chance; watch whether it holds next week.`, '');
  L.push(`## Held-out comparison (test window ${dET(H.testFrom)} → ${dET(H.last)}, ${H.testDays} days${H.overlap ? ', **overlaps the shipped training data**' : ', all after the shipped trainedThrough'})`, '');
  L.push('| Model | Log loss | Brier | Accuracy | Forecasts |', '|---|---|---|---|---|');
  L.push(`| Shipped coefficients | ${f5(H.shipped.ll)} | ${f5(H.shipped.brier)} | ${H.shipped.acc}% | ${H.shipped.n.toLocaleString()} |`);
  L.push(`| Challenger (fit before ${dET(H.testFrom)}) | ${f5(H.challenger.ll)} | ${f5(H.challenger.brier)} | ${H.challenger.acc}% | ${H.challenger.n.toLocaleString()} |`);
  L.push('', `Day-block bootstrap of (shipped − challenger) log loss: ${(H.gainNewVsShipped.mean * 1e4).toFixed(2)}×10⁻⁴, 95% CI ${(H.gainNewVsShipped.ci95[0] * 1e4).toFixed(2)} to ${(H.gainNewVsShipped.ci95[1] * 1e4).toFixed(2)} (positive = challenger better).`, '');
  L.push(`## Walk-forward test of the model spec (${R.window.days} out-of-sample days, all minutes)`, '');
  L.push('| | Log loss | Brier | Accuracy |', '|---|---|---|---|');
  for (const [k, nm] of [['coin', 'Coin flip'], ['volraw', 'Volatility bands (current)'], ['volcal', 'Volatility bands recalibrated'], ['model', 'Comprehensive']]) L.push(`| ${nm} | ${f5(a[k].ll)} | ${f5(a[k].brier)} | ${a[k].acc}% |`);
  if (R.kalshi.byE.all) L.push(`| Kalshi mid (all available quotes) | ${f5(R.kalshi.byE.all.market.ll)} | — | ${R.kalshi.byE.all.market.acc}% |`);
  L.push('', `## 9-level bet rating (−4…+4), smoothed (EMA α ${E9.smoothing.a} of the edges), vs real Kalshi quotes (${E9.days} days)`, '', `Stability: level changes per contract ${E9.stability.raw.changesPerContract} raw → ${E9.stability.smooth.changesPerContract} smoothed; side flips per contract ${E9.stability.raw.signFlipsPerContract} → ${E9.stability.smooth.signFlipsPerContract}. One bet per contract at first |level| ≥ 3: smoothed ${c2(E9.firstBetMag3.all.pnlPerBet)} (${E9.firstBetMag3.all.n} bets), raw ${c2(E9.raw.firstBetMag3.all.pnlPerBet)} (${E9.raw.firstBetMag3.all.n} bets).`, '', '| Rating | Side | Edge after fee | Bets | Won | P&L / contract | 95% CI | Proven? |', '|---|---|---|---|---|---|---|---|');
  for (const b of E9.levels) L.push(`| ${lvlTxt(b.level)} | ${b.level > 0 ? 'UP' : b.level < 0 ? 'DOWN' : '—'} | ${b.lo <= -1 ? '≤ 0' : b.lo * 100 + '–' + (b.hi >= 1 ? '∞' : b.hi * 100) + ' pts'} | ${b.n.toLocaleString()} | ${b.win == null ? '—' : b.win + '%'} | ${b.pnlPerBet == null ? '—' : c2(b.pnlPerBet)} | ${b.ci95 ? c2(b.ci95[0]) + ' to ' + c2(b.ci95[1]) : '—'} | ${b.ci95 && b.ci95[0] > 0 ? '**yes**' : 'no'} |`);
  L.push('', '## Regime models vs global', '', '| Model | Log loss | vs global (×10⁻⁴) |', '|---|---|---|');
  for (const [k, v] of Object.entries(RG.overall)) L.push(`| ${k} | ${f5(v.ll)} | ${k === 'global' ? '—' : ((v.ll - G.ll) * 1e4).toFixed(2)} |`);
  L.push('', regimeWins.length ? `**FLAG: regime model(s) now beat the global model: ${regimeWins.join(', ')} — review before shipping.**` : 'No regime model beats the global per-minute model.', '');
  L.push('## Log', '', '```', ...log, `total ${((Date.now() - t0) / 1000).toFixed(0)} s`, '```', '', 'Not committed or deployed by this script.');
  fs.writeFileSync(REPORT, L.join('\n') + '\n');
  console.log(L.join('\n'));
})().catch(e => { console.error(e); process.exit(1); });
