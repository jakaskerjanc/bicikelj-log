# Per-station shrinkage K — Design note

Date: 2026-12-09
Amends: `2026-12-08-availability-accuracy-design.md` §1 (shrinkage K).
Analysis and scripts: `docs/research/2026-12-09-day-type-analysis/`.

## Why

Each day type's profile is `(n · own + K · group) / (n + K)`. Here `group` is the station's own
weekday or weekend average, and `n` is about 2.5–3 recency-weighted days per day type. K was one
number per field for the whole system, estimated from Mon–Fri (bikes ≈ 45 on 2026-12-08). Most
stations' day types differ only by noise, so the estimate says "pool hard". That flattened the few
stations with real, repeatable differences. Masarykova DDC empties on Sunday evenings (≈ 0.2 bikes at
22:00 vs 8–14 on Saturdays), but the published Sunday showed 5.8.

Lowering K for everyone doesn't work: K = 8 is almost free but barely moves those stations, and K ≈ 0
fixes them at ≈ +4 % bikes MAE and +12 % empty-Brier (review §3.1).

## What changed

**K per station × group (weekday / weekend) × field**, estimated each night from the same 56-day
window (option A; a longer window only for K was rejected: it would be slow to notice changes, need
3× the data per night, and the logs only go back to 2026-09-11).

```
K_s = σ²_s / τ̂²,   τ̂² = w · τ²_s + (1 − w) · max(τ²_system, 0),   clamped to [2, 1000]
```

- σ²_s: the station's mean within-type day-to-day variance; τ²_s: the variance of its type means
  minus σ²_s / n̄ (may be negative). τ²_system is the same over all stations of the group, as before.
- Weekday group: Mon–Fri. Weekend group: Sat vs Sun. Before, weekends reused the Mon–Fri K, which was
  never measured on weekends. System-wide the Sat-vs-Sun K is at the 1000 cap for bikes and docks.
- **w = 0.5** (`STATION_K_WEIGHT`): half the station's own evidence, half the system's.
- Too little data for a station or group: the system K for that group, else the Mon–Fri system K
  (or 8 without that either).
- Holidays are still shrunk toward Sunday with the system Mon–Fri K: their difference from Sunday is
  not part of any per-station estimate.
- `Recipe.station_k_weight` (None = one K, as published until now: `GLOBAL_K`). A fixed `Recipe.k`
  overrides it.

On 2026-12-09 data: weekend K median 1000 (most stations: Saturday = Sunday), 8 stations below 8.
Weekday K median 40, 7 stations below 8. Masarykova: weekday 6.6, weekend 2.1. Its published Sunday
22:00 goes 5.8 → 2.8 and Saturday 6.7 → 10.1. Kolezija (Sunday fuller than Saturday) moves the
right way but only a little. Citypark is unchanged: its Sunday differs in movement (frozen counts),
not in level.

## Output contract (additive)

- `meta.json`: `"k"` and `"k_by_field"` unchanged (system Mon–Fri K, for v1 readers). New
  `"station_k_weight": 0.5` (null when K isn't per station).
- Each `meta.json` station gets `"k": {"weekday": …, "weekend": …}`, the bikes K per group it has data
  for (absent with no data). It's a diagnostic; the frontend ignores it.

## Backtest (uncalibrated, vs one K; `tune_station_k.py`)

Bikes MAE Δ % (±SE, days better) / empty-Brier Δ %:

| w | 2026-11-18 – 12-08 (21 days) | 2026-10-28 – 11-17 (19 days) |
|---|---|---|
| 0.25 | −0.20 (±0.06, 17) / −0.07 | −0.16 (±0.06, 15) / −0.06 |
| **0.5** | **−0.28 (±0.11, 16) / −0.15** | **−0.25 (±0.11, 14) / −0.18** |
| 0.75 | −0.31 (±0.15, 16) / −0.18 | −0.31 (±0.14, 14) / −0.26 |
| 1.0 | −0.33 (±0.18, 16) / −0.18 | −0.35 (±0.17, 14) / −0.32 |

Small but consistent: few stations differ, so the system average moves little. Higher w gains a few
hundredths more but is noisier per night, so 0.5. Full-Brier is unchanged (±0.1 %). The calibrated
comparison is in `python -m bicikelj_log.backtest` as "production, one K".

## How fast a new difference shows (`detection_lag.py`)

Five stations with Saturday ≈ Sunday got their Sunday evenings (18–24 h) set to 0 bikes from
2026-10-18. For each following Sunday, the share of that change the morning's published Sunday showed
(the window before the change had only 37 days of data):

| Changed Sundays seen | 1 | 2 | 3 | 4 | 5 | 6 | 7 |
|---|---|---|---|---|---|---|---|
| one K | 19 % | 28 % | 23 % | 30 % | 35 % | 40 % | 44 % |
| per station, w = 0.5 | 20 % | 29 % | 25 % | 32 % | 37 % | 49 % | 58 % |
| median weekend K (w = 0.5) | 22 | 41 | 18 | 20 | 18 | 6 | 5.5 |

The first ~20–35 % shows up with any K. It comes through the group average, which pulls Saturday down
too. Per-station K starts to separate Sunday from Saturday once the changed Sundays outnumber the old
ones in the window: **after about 6 weeks half the change shows, and all of it only after the old
days leave the 8-week window.** A change that small (relative to the station's noise) never stands out
is never picked up; it also doesn't matter much for the forecast.

If that's too slow, weight the K estimate by recency (as the profiles are). Not done: it would make K
wobble more from night to night.

## Not done

- A weekday/weekend split of the live-forecast table and fade rate (shopping stations: frozen Sundays).
- Per-station K for holidays.
