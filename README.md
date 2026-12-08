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
