# Weekly 15-min model check — Dec 14, 2026

- **Model changed:** no — shipped coefficients kept. challenger worse on the held-out blocks → coefficients kept.
- Model last updated: Dec 9, 2026 · data through (trained through): Dec 9, 2026 · last checked: Dec 14, 2026
- Newest block in the data: Dec 14, 2026; blocks after the shipped model's trainedThrough: 4.76 days.

- Caution: 9 rating levels were tested, so one level clearing zero at 95% can happen by chance; watch whether it holds next week.

## Held-out comparison (test window Nov 30, 2026 → Dec 14, 2026, 14 days, **overlaps the shipped training data**)

| Model | Log loss | Brier | Accuracy | Forecasts |
|---|---|---|---|---|
| Shipped coefficients | 0.47608 | 0.16120 | 74.31% | 20,160 |
| Challenger (fit before Nov 30, 2026) | 0.47632 | 0.16129 | 74.32% | 20,160 |

Day-block bootstrap of (shipped − challenger) log loss: -2.36×10⁻⁴, 95% CI -4.37 to -0.75 (positive = challenger better).

## Walk-forward test of the model spec (312 out-of-sample days, all minutes)

| | Log loss | Brier | Accuracy |
|---|---|---|---|
| Coin flip | 0.69310 | 0.25000 | 49.6% |
| Volatility bands (current) | 0.46880 | 0.15770 | 75.4% |
| Volatility bands recalibrated | 0.46830 | 0.15730 | 75.4% |
| Comprehensive | 0.46740 | 0.15700 | 75.5% |
| Kalshi mid (all available quotes) | 0.47270 | — | 75.4% |

## 9-level bet rating (−4…+4), smoothed (EMA α 0.3 of the edges), vs real Kalshi quotes (45 days)

Stability: level changes per contract 6.91 raw → 3.01 smoothed; side flips per contract 1.13 → 0.21. One bet per contract at first |level| ≥ 3: smoothed +0.74¢ (1084 bets), raw +0.73¢ (2330 bets).

| Rating | Side | Edge after fee | Bets | Won | P&L / contract | 95% CI | Proven? |
|---|---|---|---|---|---|---|---|
| −4 | DOWN | 10–∞ pts | 326 | 52.5% | +10.90¢ | +1.02¢ to +20.52¢ | **yes** |
| −3 | DOWN | 5–10 pts | 1,811 | 57% | +5.00¢ | +0.96¢ to +8.95¢ | **yes** |
| −2 | DOWN | 2–5 pts | 5,748 | 57.2% | +0.74¢ | -1.54¢ to +3.05¢ | no |
| −1 | DOWN | 0–2 pts | 9,209 | 58.9% | +0.09¢ | -1.48¢ to +1.67¢ | no |
| 0 | — | ≤ 0 | 20,148 | 53.6% | -1.47¢ | -2.19¢ to -0.79¢ | no |
| +1 | UP | 0–2 pts | 9,584 | 54.1% | -1.34¢ | -3.06¢ to +0.31¢ | no |
| +2 | UP | 2–5 pts | 6,103 | 55.1% | +0.86¢ | -1.46¢ to +3.11¢ | no |
| +3 | UP | 5–10 pts | 2,099 | 49.7% | +1.13¢ | -3.03¢ to +5.04¢ | no |
| +4 | UP | 10–∞ pts | 520 | 40% | -3.71¢ | -12.59¢ to +5.17¢ | no |

## Regime models vs global

| Model | Log loss | vs global (×10⁻⁴) |
|---|---|---|
| global | 0.48199 | — |
| type@100 | 0.48295 | 9.66 |
| vol@100 | 0.48252 | 5.26 |
| typevol@100 | 0.48430 | 23.11 |
| type@1000 | 0.48218 | 1.88 |
| vol@1000 | 0.48216 | 1.72 |
| typevol@1000 | 0.48242 | 4.36 |
| type@10000 | 0.48199 | 0.01 |
| vol@10000 | 0.48203 | 0.45 |
| typevol@10000 | 0.48200 | 0.14 |

No regime model beats the global per-minute model.

## Log

```
Weekly refit started 2026-12-14T11:10:56.854Z; shipped model updated Dec 9, 2026, trained through Dec 9, 2026
  fetch1m.js 370 ok (4 s)
  fetchKalshi.js  ok (189 s)
  build.js  ok (18 s)
  evaluate.js  ok (36 s)
  flow.js  ok (2 s)
  summarize.js  ok (1 s)
  existing.js 30 ok (3 s)
  report.js  ok (2 s)
  edge.js  ok (3 s)
  edge9.js  ok (3 s)
  regimes.js  ok (21 s)
  pooled.js  ok (19 s)
  holdout.js  ok (3 s)
total 303 s
```

Not committed or deployed by this script.
