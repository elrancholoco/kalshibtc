# Weekly 15-min model check — Dec 9, 2026

- **Model changed:** YES — coefficients replaced. the feature set changed (volume-flow features added and chosen by the walk-forward test) → coefficients replaced by a refit on all data.
- Model last updated: Dec 9, 2026 · data through (trained through): Dec 9, 2026 · last checked: Dec 9, 2026
- Newest block in the data: Dec 9, 2026; blocks after the shipped model's trainedThrough: 0.82 days.

- Caution: 9 rating levels were tested, so one level clearing zero at 95% can happen by chance; watch whether it holds next week.

## Held-out comparison (test window Nov 25, 2026 → Dec 9, 2026, 14 days, **overlaps the shipped training data**)

| Model | Log loss | Brier | Accuracy | Forecasts |
|---|---|---|---|---|
| Shipped coefficients | 0.47884 | 0.16224 | 74.2% | 20,160 |
| Challenger (fit before Nov 25, 2026) | 0.47939 | 0.16244 | 74.08% | 20,160 |

Day-block bootstrap of (shipped − challenger) log loss: -5.51×10⁻⁴, 95% CI -14.64 to 3.16 (positive = challenger better).

## Walk-forward test of the model spec (310 out-of-sample days, all minutes)

| | Log loss | Brier | Accuracy |
|---|---|---|---|
| Coin flip | 0.69310 | 0.25000 | 49.5% |
| Volatility bands (current) | 0.46850 | 0.15760 | 75.4% |
| Volatility bands recalibrated | 0.46810 | 0.15720 | 75.4% |
| Comprehensive | 0.46720 | 0.15690 | 75.5% |
| Kalshi mid (all available quotes) | 0.47360 | — | 75.3% |

## 9-level bet rating (−4…+4), smoothed (EMA α 0.3 of the edges), vs real Kalshi quotes (40 days)

Stability: level changes per contract 6.89 raw → 2.98 smoothed; side flips per contract 1.14 → 0.21. One bet per contract at first |level| ≥ 3: smoothed +1.28¢ (946 bets), raw +0.86¢ (2031 bets).

| Rating | Side | Edge after fee | Bets | Won | P&L / contract | 95% CI | Proven? |
|---|---|---|---|---|---|---|---|
| −4 | DOWN | 10–∞ pts | 274 | 54.7% | +14.14¢ | +3.98¢ to +23.28¢ | **yes** |
| −3 | DOWN | 5–10 pts | 1,594 | 57.2% | +5.59¢ | +1.31¢ to +9.76¢ | **yes** |
| −2 | DOWN | 2–5 pts | 4,991 | 57.3% | +1.19¢ | -1.27¢ to +3.63¢ | no |
| −1 | DOWN | 0–2 pts | 8,208 | 59.4% | +0.50¢ | -1.16¢ to +2.31¢ | no |
| 0 | — | ≤ 0 | 17,947 | 53.5% | -1.44¢ | -2.16¢ to -0.69¢ | no |
| +1 | UP | 0–2 pts | 8,649 | 53.4% | -1.43¢ | -3.19¢ to +0.43¢ | no |
| +2 | UP | 2–5 pts | 5,459 | 54.1% | +0.67¢ | -1.74¢ to +3.16¢ | no |
| +3 | UP | 5–10 pts | 1,825 | 49% | +0.94¢ | -3.36¢ to +5.15¢ | no |
| +4 | UP | 10–∞ pts | 490 | 40.8% | -3.04¢ | -12.79¢ to +6.68¢ | no |

## Regime models vs global

| Model | Log loss | vs global (×10⁻⁴) |
|---|---|---|
| global | 0.48193 | — |
| type@100 | 0.48288 | 9.51 |
| vol@100 | 0.48250 | 5.78 |
| typevol@100 | 0.48416 | 22.35 |
| type@1000 | 0.48215 | 2.23 |
| vol@1000 | 0.48211 | 1.81 |
| typevol@1000 | 0.48237 | 4.45 |
| type@10000 | 0.48194 | 0.17 |
| vol@10000 | 0.48197 | 0.48 |
| typevol@10000 | 0.48195 | 0.28 |

No regime model beats the global per-minute model.

## Log

```
Weekly refit started 2026-12-09T17:09:03.700Z; shipped model updated Dec 8, 2026, trained through Dec 8, 2026
  build.js  ok (18 s)
  evaluate.js  ok (34 s)
  flow.js  ok (2 s)
  summarize.js  ok (1 s)
  existing.js 30 ok (3 s)
  report.js  ok (2 s)
  edge.js  ok (2 s)
  edge9.js  ok (3 s)
  regimes.js  ok (20 s)
  pooled.js  ok (19 s)
  holdout.js  ok (3 s)
total 133 s
```

Not committed or deployed by this script.
