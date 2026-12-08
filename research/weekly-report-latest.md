# Weekly 15-min model check — Dec 8, 2026

- **Model changed:** no — shipped coefficients kept. only 0.04 days of blocks after the shipped model's trainedThrough (need at least 3) — the held-out window mostly overlaps the shipped model's own training data, which favours the shipped coefficients, so no fair test yet → coefficients kept.
- Model last updated: Dec 8, 2026 · data through (trained through): Dec 8, 2026 · last checked: Dec 8, 2026
- Newest block in the data: Dec 8, 2026; blocks after the shipped model's trainedThrough: 0.04 days.

- Caution: 9 rating levels were tested, so one level clearing zero at 95% can happen by chance; watch whether it holds next week.

## Held-out comparison (test window Nov 24, 2026 → Dec 8, 2026, 14 days, **overlaps the shipped training data**)

| Model | Log loss | Brier | Accuracy | Forecasts |
|---|---|---|---|---|
| Shipped coefficients | 0.47834 | 0.16208 | 74.2% | 20,160 |
| Challenger (fit before Nov 24, 2026) | 0.47861 | 0.16217 | 74.13% | 20,160 |

Day-block bootstrap of (shipped − challenger) log loss: -2.67×10⁻⁴, 95% CI -3.66 to -1.85 (positive = challenger better).

## Walk-forward test of the model spec (309 out-of-sample days, all minutes)

| | Log loss | Brier | Accuracy |
|---|---|---|---|
| Coin flip | 0.69310 | 0.25000 | 49.5% |
| Volatility bands (current) | 0.46850 | 0.15750 | 75.4% |
| Volatility bands recalibrated | 0.46800 | 0.15720 | 75.4% |
| Comprehensive | 0.46740 | 0.15700 | 75.5% |
| Kalshi mid (all available quotes) | 0.47340 | — | 75.4% |

## 9-level bet rating (−4…+4) vs real Kalshi quotes (39 days)

| Rating | Side | Edge after fee | Bets | Won | P&L / contract | 95% CI | Proven? |
|---|---|---|---|---|---|---|---|
| −4 | DOWN | 10–∞ pts | 704 | 48.2% | +6.92¢ | +1.09¢ to +12.73¢ | **yes** |
| −3 | DOWN | 5–10 pts | 2,533 | 55.2% | +3.52¢ | +0.60¢ to +6.49¢ | **yes** |
| −2 | DOWN | 2–5 pts | 5,437 | 56.7% | -0.06¢ | -2.01¢ to +1.87¢ | no |
| −1 | DOWN | 0–2 pts | 9,021 | 66.5% | +0.56¢ | -0.75¢ to +1.84¢ | no |
| 0 | — | ≤ 0 | 13,028 | 50.2% | -1.54¢ | -2.44¢ to -0.65¢ | no |
| +1 | UP | 0–2 pts | 8,932 | 60.4% | -1.52¢ | -2.93¢ to -0.21¢ | no |
| +2 | UP | 2–5 pts | 5,488 | 51.7% | -1.10¢ | -3.10¢ to +1.02¢ | no |
| +3 | UP | 5–10 pts | 2,448 | 49.9% | +2.10¢ | -0.96¢ to +5.08¢ | no |
| +4 | UP | 10–∞ pts | 836 | 39.2% | -0.74¢ | -6.94¢ to +5.34¢ | no |

## Regime models vs global

| Model | Log loss | vs global (×10⁻⁴) |
|---|---|---|
| global | 0.48219 | — |
| type@100 | 0.48293 | 7.43 |
| vol@100 | 0.48264 | 4.53 |
| typevol@100 | 0.48387 | 16.78 |
| type@1000 | 0.48237 | 1.77 |
| vol@1000 | 0.48237 | 1.77 |
| typevol@1000 | 0.48253 | 3.37 |
| type@10000 | 0.48220 | 0.12 |
| vol@10000 | 0.48223 | 0.44 |
| typevol@10000 | 0.48221 | 0.15 |

No regime model beats the global per-minute model.

## Log

```
Weekly refit started 2026-12-08T22:25:24.308Z; shipped model updated Dec 8, 2026, trained through Dec 8, 2026
  build.js  ok (15 s)
  evaluate.js  ok (29 s)
  existing.js 30 ok (3 s)
  report.js  ok (2 s)
  edge.js  ok (2 s)
  edge9.js  ok (2 s)
  regimes.js  ok (15 s)
  pooled.js  ok (13 s)
  holdout.js  ok (2 s)
total 86 s
```

Not committed or deployed by this script.
