# Typical availability: accuracy revision — Design note

Date: 2026-12-08
Source: `docs/research/2026-12-08-data-and-methodology-review.md` (the "review"; § numbers below refer to it).
Amends: `2026-09-23-typical-availability-design.md` (backend recipe and output contract) and
`2026-11-02-trip-planner-design.md` (how the planner reads availability).

All changes are additive to the `typical/v1/` contract: no file, field or blob path is renamed or
removed, and the field meanings stay the same (bikes, docks, p_empty, p_full per 15-minute slot).

## 1. Profile math (review §3.1, §3.3, §3.7, Q1–Q4)

| | Before | Now |
|---|---|---|
| Recency half-life | 21 days | **14 days** |
| Shrinkage K | 2 (fixed) | **Empirical Bayes per field**, fitted each night; 8 when there is too little data |
| Dead-sensor polls (`bikes = 0 ∧ docks = 0` while installed and renting) | counted as empty *and* full | **dropped** like non-renting polls |
| `p_empty`, `p_full` | as estimated | **smoothed with a [1, 2, 1] kernel** over neighbouring slots |

- **Empirical-Bayes K** (`typical.empirical_k`, as `eb_K()` in the review's backtest). Over the
  window's Mon–Fri days, per field: σ² = mean within-type day-to-day variance of a station-slot's
  daily values; τ² = variance of the five weekday means minus σ²/n̄ (the part that is only noise).
  K = σ²/τ², clamped to [2, 1000]. Days are unweighted here. K is used, like the backtested variant,
  directly against n = Σ recency weights. On 2026-12-08 data: bikes 45, docks 44, p_empty 41,
  p_full 87 — so a weekday profile is mostly the station's pooled weekday profile plus a small,
  noise-filtered weekday deviation. That is what the data supports: Tue–Thu are statistically
  interchangeable; Monday morning and Friday evening carry some real signal (review §2.8).
- **Smoothing** treats a missing neighbour as absent (no wrap-around midnight) and never fills a
  slot that had no data. Bikes and docks are not smoothed (no MAE gain, review §4.2).
- Holidays are still shrunk toward the final (pre-smoothing) Sunday profile.
- `meta.json` keeps `"k"` as one number (the bikes K, for v1 readers) and adds
  `"k_by_field"` and `"probability_smoothing": [1, 2, 1]`. `"half_life_days"` is 14.
- `typical.Recipe` holds these choices; `PRODUCTION` is what the job publishes and `LEGACY` is
  the 2026-09 recipe, kept for the backtest and the golden test.
- Not done: the damped "last 7 days" level correction (review R4). It was the largest single
  MAE gain in the review but was not in the scope of this change; see the follow-ups in the PR.
