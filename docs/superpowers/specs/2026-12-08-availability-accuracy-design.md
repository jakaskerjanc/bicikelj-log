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
  **Since 2026-12-09 K is estimated per station and per weekday/weekend group**, partly pooled
  with this system value: `2026-12-09-per-station-k-design.md`.
- **Smoothing** treats a missing neighbour as absent (no wrap-around midnight) and never fills a
  slot that had no data. Bikes and docks are not smoothed (no MAE gain, review §4.2).
- Holidays are still shrunk toward the final (pre-smoothing) Sunday profile.
- `meta.json` keeps `"k"` as one number (the bikes K, for v1 readers) and adds
  `"k_by_field"` and `"probability_smoothing": [1, 2, 1]`. `"half_life_days"` is 14.
- `typical.Recipe` holds these choices; `PRODUCTION` is what the job publishes and `LEGACY` is
  the 2026-09 recipe, kept for the backtest and the golden test.
- Not done: the damped "last 7 days" level correction (review R4). It was the largest single
  MAE gain in the review but was not in the scope of this change; see the follow-ups in the PR.

## 2. Calibrated probabilities (review §3.2, §4.4, R2)

Raw `p_empty` / `p_full` were over-confident: cells published at 0.6–0.8 were empty about 42 % of
the time. The job now publishes calibrated probabilities (`typical.build_calibrated`):

1. Build today's profiles as in §1.
2. **Fit, leave-future-out.** For each of the 21 days D before today (holidays skipped), rebuild the
   profile of D's day type exactly as the job would have built it on the morning of D, from the data
   the job has loaded (so never older than today − 56 days: the oldest of those rebuilds sees 35 days
   instead of 56, which with a 14-day half-life carries ≥ 82 % of the weight). Pair each
   station-slot's predicted p with D's observed share of empty (full) polls.
3. Bin the pairs into 20 equal-width bins of predicted p; bins with < 100 pairs are pooled with the
   next one; pool-adjacent-violators makes the map monotone. The map is linear between bin centres
   (mean p in the bin) and flat beyond the ends. Fewer than 1,000 pairs: no map, raw values published.
4. Apply the map to every profile's `p_empty` / `p_full` (bikes and docks are untouched).

The fitted maps are published in `meta.json`:

```json
"calibration": {
  "method": "binned isotonic, refitted nightly on the previous days' outcomes",
  "from": "2026-11-17", "to": "2026-12-07", "days": 21,
  "p_empty": {"x": [0.0101, 0.0727, ...], "y": [0.0209, 0.0565, ...], "n": [105470, 25651, ...]},
  "p_full": {...}
}
```

On 2026-12-08 the p_empty map sends 0.01 → 0.02, 0.22 → 0.14, 0.42 → 0.27 and 0.67 → 0.45, close
to the review's `p_cal ≈ 0.55·p` above 0.2. The frontend's colour thresholds (0.1 / 0.3 / 0.6) are
unchanged: they now mean what they say, and fewer stations are painted red or orange.

Cost: 21 extra single-day-type builds. On the real 57-file window the whole job took 76 s and
436 MB peak RSS locally (was 21 s / 391 MB); the job has 0.5 vCPU, 1 GiB and a 900 s timeout.

## 3. Live nowcast in the trip planner (review §4.6, R1)

For a pickup or drop-off moment within **8 hours** of now, the planner adjusts the typical values
with the live `station_status` feed (`frontend/src/trip/nowcast.ts`):

- **Counts:** `forecast(t) = profile(t) + (live_now − profile(now)) · 0.986^(minutes ahead / 15)`,
  clamped at 0. Right now it is the live count; the deviation fades with a ~12 h half-life. Shown as
  "≈ N bikes" / "≈ N free docks" next to the chance.
- **Chances:** a lookup table published by the nightly job in `meta.json` → `"nowcast"`:
  `p_empty[lead][live bikes 0..6+][decile of the (calibrated) profile p_empty at t]`, and the same
  for `p_full` with live free docks, for leads of 15 min, 30 min, 1, 2, 4 and 8 h. It is refitted
  every night from the same leave-future-out rebuilds as the calibration (§2): the "live" value is
  the slot mean at t − lead (floored), the outcome is the observed share of empty (full) polls at t.
  Cells with fewer than 30 observations are `null`. The frontend interpolates linearly between
  leads, uses the nearest decile within ±2 when a cell is empty, and otherwise keeps the typical
  chance. A station that is not renting (returning) counts as 0 bikes (free docks).
- **When it is not used** (plain typical values instead): no live data yet, the feed failed, the
  feed's `last_updated` is more than 10 minutes old (`LIVE_STALE_MS`), the station is missing from
  the feed, the moment is more than 8 h ahead or in the past, or (for chances only) `meta.json`
  has no table (published before this change).
- **Labels:** each pickup/drop-off line says "Live forecast · ≈N bikes" or "Typical"; when only the
  count is live-adjusted (older `meta.json`), "Typical chance · ≈N bikes (live)".
- The feed is read while a trip has a start and a destination (as well as in live map mode),
  refreshed every 30 s. The trip is re-planned once when live data first arrives, not on every
  refresh, so the chosen stations do not jump around. Directions legs are cached, so this costs
  no extra routing requests for the same stations.

## 4. Special-day calendar (review §3.5, R5)

`daytypes.special_day(date)` marks **reduced** weekdays (never weekends or public holidays, which
already have their own types): weekdays of the Christmas week (24–31 Dec and 1–2 Jan that are not
holidays; 2026: 24, 28, 29, 30, 31 Dec, which is also the school and university Christmas break)
and bridge days (a Monday before a Tuesday holiday or a Friday after a Thursday holiday, e.g.
26 Jun 2026, 26 Apr 2027). Public holidays still come from the `holidays` package.

- Reduced days are **left out of every profile's training data**, so they don't pull the normal
  weekday profiles down for weeks afterwards, and are **published as using the Saturday profile**:
  there is no history of such days yet (data starts Sep 2026), commuter flows are much weaker, and
  the review suggested a Saturday prior. They are also left out of the calibration and nowcast fits.
- **School breaks (autumn, winter, May Day) are deliberately not special.** The first version left
  them out of training. The backtest showed that costs accuracy: on the Oct–Nov window (which
  contains the 26–30 Oct autumn break), production vs legacy was bikes MAE −0.6 % / empty-Brier
  −9.1 % / full-Brier −11.8 % with the exclusion and −2.0 % / −11.0 % / −12.2 % without it. That
  matches the review (§3.5: errors in the autumn break were not unusual). The `holidays` package
  has no Slovenian school-break data, so a school calendar would also need yearly hand maintenance.
- **Design choice, least invasive:** no new day type or file. `meta.json` gets
  `"special_days": {"2026-12-24": "sat", "2026-12-28": "sat", ...}` (next 365 days). The trip
  planner reads a date as: public holiday → Sunday (unchanged), special day → the named profile,
  otherwise its weekday. Old frontends ignore the field and keep treating these days as normal
  weekdays (the behaviour before this change); new frontends with an old `meta.json` see no
  special days.
- The map's day chips stay Mon–Sun: they pick a day of the week, not a date.

## 5. Uncertainty, confidence and the backtest (review §3.6, §3.8, §4.5, R6–R8)

### 5a. Spread and per-station confidence

- **Spread.** Each profile station gets `bikes_p10`, `bikes_p90`, `docks_p10`, `docks_p90` (whole
  numbers, 96 slots, `null` = unknown): the recency-weighted 10th and 90th percentile of the
  station-slot's daily values over its weekday or weekend group (the shrinkage prior's days, ~40 or
  ~16 in the window), shifted by (profile value − group mean) so the band sits around the published
  value, floored at 0. Fewer than 5 days with data: `null`. The day-to-day SD is ~5 bikes (review
  §4.5), so the band is wide on purpose: it is honest. The UI shows "Usually 3–11 bikes" in the
  station panel and "Typical · usually 3–11 bikes" on a trip's pickup and drop-off when no live
  forecast applies.
- **Per-station confidence.** Each `meta.json` station gets `days_used` (Σ recency weights of the
  window days on which that station had usable data, all day types) and `low_confidence`
  (`days_used` below half the system's). A new or long-absent station (station 38 was out for 62
  days, review §2.4) is therefore flagged until it has about two weeks of data; with the large
  empirical-Bayes K its profile starts from its own pooled weekday/weekend values. The station
  panel says "Limited data for this station" and the trip result shows "Limited data".
- **Sizes (gzipped, 2026-12-08 data):** day files 25 KB → 34 KB each (the spread adds four integer
  arrays per station); `meta.json` 2.3 KB → 3.9 KB (calibration, nowcast table, special days,
  station fields).
- **Compatibility:** all fields are additive. The current frontend ignores them; the new frontend
  treats each as optional (old JSON: no range line, no confidence flag) and drops a malformed
  spread series instead of failing the day.

### 5b. Backtest CLI and results

`python -m bicikelj_log.backtest` (README, "Backtest") replays the job leave-future-out with the
production functions and compares it with the 2026-09 recipe (`legacy`, which reproduces the
review's "PROD" numbers exactly) and baselines. Results on the 2026-12-08 download
(Δ vs legacy, paired by day; SE ≈ 0.7–0.8 % for MAE):

| Window | Method | Bikes MAE | Δ | Empty Brier | Δ | Full Brier | Δ |
|---|---|---|---|---|---|---|---|
| 17 Nov–7 Dec (21 d) | legacy | 4.301 | | 0.0503 | | 0.0398 | |
| | **production** | **4.191** | **−2.6 %** (15/21 days better) | **0.0450** | **−10.5 %** | **0.0375** | **−5.9 %** |
| | production before calibration | 4.191 | −2.6 % | 0.0476 | −5.3 % | 0.0382 | −4.1 % |
| 27 Oct–16 Nov (19 d) | legacy | 4.359 | | 0.0619 | | 0.0443 | |
| | **production** | **4.270** | **−2.0 %** (14/19) | **0.0551** | **−11.0 %** | **0.0389** | **−12.2 %** |
| | production before calibration | 4.270 | −2.0 % | 0.0586 | −5.3 % | 0.0413 | −6.7 % |

After calibration, cells published in the 0.3–0.6 band were empty 39.0 % of the time (mean
published 0.393) in the Dec window, against 21 % before. In the Oct–Nov window the map still
lagged the falling emptiness (published 0.407, observed 0.332), because a trailing 21-day fit
trails a trend. The
nowcast (§3) is not scored by the CLI; the review's §4.6 numbers are the evidence for it.
