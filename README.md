# KalshiBTC

Hourly (and 15-minute) Bitcoin settlement probabilities for Kalshi's KXBTCD / KXBTC15M markets. Includes a 6-hour table of 15-minute ending prices and percent changes (Coinbase OHLC4 as a BRTI 60-second-average proxy) and a 24-hour price chart with least-squares polynomial trendlines.
Static HTML/CSS/JS, no build step, no external libraries. A tiny Node server serves the files and a read-only Kalshi proxy.

**Deploy:** see [DEPLOY.md](DEPLOY.md) for step-by-step Render and Railway instructions.

<!-- Replace elrancholoco/kalshibtc with your public GitHub repo after you push this package.
     The button will not work until that public URL exists. -->
[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/elrancholoco/kalshibtc)

## Run locally

```bash
node server.js          # then open http://localhost:8787
# or: PORT=9099 node server.js
```

`server.js` binds `0.0.0.0`, listens on `process.env.PORT` (or a port argument, or 8787), serves `GET /healthz`, and proxies `GET /kalshi/*` → `https://api.elections.kalshi.com/trade-api/v2/*` (GET only, `events|markets|series` paths only). This is needed because Kalshi's API returns **403 to any request carrying a browser Origin header**, so a web page can't read Kalshi directly. The front end calls `/kalshi/...` on the same origin, so the proxy works on localhost or any hosted domain.

**Static only (no Kalshi):** open `index.html` or serve the folder with any static host. Coinbase data works (CORS `*`); Kalshi prices, BRTI history, the BRTI basis and Kalshi blending show as *unavailable*, and no Kalshi side is recommended.

## Data
- Coinbase Exchange candles (1m / 5m / 1h) and Coinbase spot: **proxy** for the CF Benchmarks BRTI.
- Kalshi: current hourly event (cadence `hourly`), current 15-min market, and ~1000 settled 15-min markets whose
  `floor_strike` / `expiration_value` are real BRTI 60-second averages (every 15 min, ~10 days).
- Live second-by-second BRTI is licensed and not used; the locked-in part of the final minute cannot be measured.

## Model (also explained on the "Model & Settings" page)
Lognormal (or Student-t) settlement distribution; horizon = time to settlement minus 40 s to approximate the 60-second
average; volatility = blend of realized 1-min vol and this clock hour's typical vol; drift from four trends weighted by
their accuracy at this clock hour; walk-forward backtest over 14 days of 5-min candles; calibration of drift and vol
scale by log loss (Coinbase outcomes, proxy). Kalshi blend 70% (40% when trends disagree with Kalshi).
Edge = P(win) − ask − Kalshi taker fee `roundup(0.07 × C × P × (1−P))` (fee schedule effective July 7, 2026;
fee multiplier 1 on both series). No side is recommended under 2 probability points of edge after fees.

Not financial advice.

## 15-min page additions
- **Decision panel** (top): P(Up)/P(Down), market ask + fee-adjusted edge, Bet Rating 1–5 from a ridge-logistic ensemble (vol model, shrunk same-time rate, EMA/momentum, 60m polynomial) — walk-forward calibration shown on page. Not financial advice.
- **Prediction graph**: SMA/EMA 5/15/60, multiple polynomial fits (window 15m–6h, order 1–6) with 24h MAE, forecast band to the contract close.
- **Same-time trends**: up/down rate per ET ending slot over 7/30/60/90/180 days, fed by `GET /api/endings` (server-cached 15-min endings; exact 1-minute OHLC4 BRTI proxy, rebuilt at start).

## Stats tab (#stats) — market types
`GET /api/endings?days=N[&step=3600]` now caches **368 days** (360-day window + 7 days of lookback): 15-minute-candle
approximations first (~40 s after a restart), then exact 1-minute OHLC4 endings newest-first (~10 min for the full year,
throttled to ~3 Coinbase requests/s). `step=3600` returns hourly endings only. The page shows when it is still building.

Every 15-minute mark is labelled using **only endings at or before that mark** (`js/regime.js`); a block's type is the
type at its start. Inputs: z24 = 24h log return ÷ trailing-7d realized daily vol; 24h realized daily vol (rv24);
3d / 7d returns; the run-up into the trailing-7d high and the pull-back from it; the drop into the trailing-7d low and
the bounce from it; price vs a rising/falling 24h EMA. Rules, in order (thresholds frozen 2026-12-08 from 360 days):

| Type | Rule | Calibration frequency |
|---|---|---|
| Large-rise correction | run-up into 7d high ≥ **+10.54%** (P90), now ≥ **1.5%** below the high, retraced ≤ **50%** of the run-up | 6.0% |
| Declining correction | drop into 7d low ≥ **12.51%** (P90), now ≥ 1.5% above the low, recovered ≤ 50% | 6.5% |
| Rising | z24 > **+0.58**, price above a rising 24h EMA | 18.4% |
| Declining | z24 < **−0.58**, price below a falling 24h EMA | 21.6% |
| Steady | otherwise, rv24 < **2.00%/day** (51st percentile) | 31.7% |
| Variable (choppy) | otherwise, rv24 ≥ 2.00%/day | 15.9% |

If both corrections apply, the more recent extreme wins. Slot stats rank by the Wilson 95% lower bound and mark
Bonferroni / Benjamini-Hochberg-FDR significance (exact binomial, vs 50% and vs the type's base up rate).

## 15-min comprehensive model (KXBTC15M)

The 15-min decision panel uses one ridge-logistic model per elapsed minute (0–14) of the current block (`js/m15model.js`, coefficients in `js/m15coef.js`).
Inputs, all computed from data at or before the decision time: the volatility-band probability (spot vs price to beat, 60-min realized vol; unpenalized),
1h/24h vol ratio, momentum over 1/5/15/30/60 min, price vs EMA 15, EMA 5 − EMA 60, EMA 60 slope, previous two blocks and the up/down streak,
a 30-min linear and a 60-min quadratic fit projected to the close, and (since Dec 9, 2026) Coinbase volume flow: up-volume share over 15 and 60 min,
volume-weighted 15-min momentum and 15-min volume vs the 24 h average (volume features use the last complete 1-minute bar). Same-time-of-day rates,
weekday × slot rates, market type, 1h/4h/24h z-scores, longer-term trend (2/4/12/24 h, EMA 4 h / 24 h slope, 24 h direction) were tested and dropped
(no out-of-sample gain).

Walk-forward test (refit every 30 days on earlier data, 310 out-of-sample days, `research/`): log loss 0.4672 vs 0.4685 for the plain volatility bands
(small but significant gain, about 0.1–0.2%). Against 31 days of real Kalshi 1-minute quotes the market mid was the better forecaster (0.4694 vs 0.4735).
The bet rating is a 9-point scale from −4 to +4: the sign is the side (+ = bet UP, − = bet DOWN) and the magnitude is the model's fee-adjusted edge
over the live Kalshi ask on that side: 1 = (0, 2] pts, 2 = (2, 5], 3 = (5, 10], 4 = >10 pts; 0 = no positive edge on either side (no bet).
Since Dec 9, 2026 the headline rating is **smoothed**: an EMA (α 0.3 per minute) of the fee-adjusted YES and NO edges over the current contract's
completed minutes (Kalshi 1-minute bid/ask closes) plus the live edge; the instantaneous rating is shown small beside it. It changes level 2.98 vs
6.89 times per contract and flips side 0.21 vs 1.14 times per contract. Smoothing the probability alone made flicker and profit worse (the ask keeps moving).
Over 40 days of real Kalshi quotes (Nov 1 – Dec 9, 2026) the smoothed −4 and −3 levels had a 95% range above zero; with 9 levels tested that can be chance.
One bet per contract at the first |rating| ≥ 3: +1.28¢/contract (946 bets, CI −1.7 to 4.3¢), not proven.
Longer-term trend features (2 h–24 h) did not help walk-forward; Coinbase volume flow did (log-loss change −2.8×10⁻⁴, CI −4.4 to −1.2). Kalshi volume /
open-interest change did not help (+2.4×10⁻⁴, CI −0.3 to 5.7; 39 days). The Kalshi taker-side trade-flow test is pending (trades not yet downloaded). Kalshi's public trades are anonymous (no trader IDs), so individual players' strategies cannot be reviewed.

### Weekly model check

```bash
cd kalshibtc-deploy && node research/weekly-refit.js        # add --skip-fetch to reuse downloaded data
```

Data lives in `$KB_DATA` (default `/workspace/kalshibtc-model/`): `m1.json` (Coinbase 1-min, 370 days) and `kalshi.json` (all settled KXBTC15M
contracts with 1-min quotes since Nov 1, 2026). Both fetches are incremental. The script then rebuilds the feature rows, runs the walk-forward test,
compares the shipped coefficients with a challenger fitted on blocks before the shipped model's `trainedThrough` on the later blocks, re-tests the
−4…+4 rating on all Kalshi quotes, and re-runs the regime comparison. runs the Kalshi trade-flow test (`research/flow.js`, if Kalshi volume / trades data exist) and the feature/smoothing summary (`research/summarize.js`). It replaces the coefficients in `js/m15coef.js` if the feature set changed, or only if the challenger is at
least as accurate on the held-out blocks (log loss and Brier both no worse) and at least 3 days of blocks exist after the shipped `trainedThrough`.
Either way it updates `meta.lastChecked` and refreshes the test tables. It writes `research/weekly-report-latest.md` and does **not** commit or deploy:
review the report, then commit, push and deploy by hand on Railway (`connect-service-source` on `elrancholoco/kalshibtc@main`) and Render
(`trigger_deploy`). A run takes about 1.5 minutes with incremental fetches (about 5 minutes if many new Kalshi contracts must be downloaded).
`js/m15coef.js` → `meta` holds `modelUpdated`, `trainedThrough`, `lastChecked` and a `headline` test summary, shown on the 15-min page under the
signal table and at the top of "Model test results".

Regime test: `node regimes.js` (per market type / volatility tercile / both, shrunk toward the global model) and `node pooled.js` (pooled vs per-minute): no regime split beat the global per-minute model out of sample, so it is what ships.

Refit: `cd research && node fetch1m.js 370 && node fetchKalshi.js 30 && node build.js && ONLY_SEL=1 SEL=volx,mom,ema,prev,poly,vflow LAMBDA=3000 node evaluate.js && cp oos.json oos_sel_3000.json && node existing.js 30 && node report.js && node edge.js && node final.js`
