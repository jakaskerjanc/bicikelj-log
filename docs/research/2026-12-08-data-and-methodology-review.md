# BicikeLJ typical availability: data audit, methodology review and backtest

Date: 2026-12-08 · Data: 89 UTC day files, 2026-09-11 → 2026-12-08 (partial first/last day) ·
Scope: `backend/src/bicikelj_log/{typical,daytypes,build_typical,models}.py`, the 2026-09-23 spec/plan, and how the
frontend uses `p_empty` / `p_full`. No source code, infra or Azure data was changed.

All analysis scripts and outputs are in
`/tmp/claude-1000/-home-jakas-Projects-bicikelj-log/c147b434-7ab2-4178-9b9b-9f0a7d1ec14d/scratchpad/analysis/`
(referred to below as `analysis/`). That folder is a scratchpad and may be wiped; copy it if you want to keep it.

---

## 1. Executive summary (ranked by impact)

1. **For same-day use, the live feed beats the typical profile by a wide margin.** Predicting a station's bikes
   15 / 60 / 120 min ahead from the live value gives an MAE of 0.39 / 1.07 / 1.67 bikes, against 4.30 for the
   profile. A simple "live value plus profile change" blend still beats the profile alone by 45 % at 4 h and 29 % at
   8 h. For "is it empty?", the Brier score is 0.014 at 15 min and 0.028 at 1 h, against 0.050 for the profile. The
   trip planner currently uses only the profile, even for "leave now". This is the biggest available win (§4.6).
2. **`p_empty` and `p_full` are badly over-confident.** Cells the map paints as "likely empty" (`p_empty ≥ 0.6`)
   were empty in only 44 % of polls (49 % in the earlier window). The 0.3–0.6 band was empty 21 % of the time.
   Over all cells, the published probabilities score slightly *worse* than a single constant base rate
   (Brier 0.0503 vs 0.0496). A recalibration map fitted on past data cuts the Brier score by about 11 % in both test
   windows. The trip planner multiplies these probabilities, so it avoids stations more than it should (§3.2, §4.4).
3. **K = 2 is far too small: most of the weekday-to-weekday difference is noise.** On real data, the within-day-type,
   day-to-day SD is 5.1 bikes per station-slot, while the true between-weekday SD is about 0.7. The empirical-Bayes
   K comes out at **37–48 days**. The odd-week/even-week reliability of the per-station weekday deviations is only
   0.42. In the backtest, K ≥ 8 (or K estimated from the data) improves bikes MAE by 1.1–1.4 % and Brier scores by
   3–5 %, consistently in both test windows. The station example at 08:00 (Mon 13.6, Tue 9.6, … Fri 13.3) is mostly
   noise. Monday morning and Friday afternoon carry some real signal; Tue–Thu are statistically interchangeable
   (§3.1).
4. **There is a strong seasonal drift, and the 21-day half-life is too slow for it.** Between Oct and Dec, station
   activity fell about 50 %, the number of empty stations fell from about 11 to 4, and roughly 70 more bikes stand in
   docks since the week of 23 Nov. A shorter half-life (7–14 d) or a "last-7-days level correction" lowers MAE by
   3.5–5 %. Combined with a large K: **−5.9 % MAE, −7 % empty-Brier, −4 to −9 % full-Brier** (§4.3). Part of this
   gain is specific to a period with a regime change.
5. **Most of the remaining day-ahead error is irreducible.** A station-slot's bikes vary by about 5 bikes SD from one
   similar day to the next, so the best possible unconditional MAE is about 3.8–4.0. Production is at 4.30. Tuning
   the profile can win at most another 5–10 %. Anything bigger needs live data or covariates (weather, events).
   Present the value as a range rather than a single number (§3.6).
6. **Data quality is very good, with a few specific defects** (§2). Polls are regular (median gap 300 s; only 2 gaps
   over 30 min). There are no duplicates, nothing out of order, and no bad lines. Station set and capacity never
   change. The defects:
   - Station 3 reported `bikes = 0, docks = 0` while "installed + renting" for about 63 h, which counts as *both*
     empty and full.
   - Station 9's capacity says 26, but bikes + docks never exceed 19.
   - Station 38 was out of service for the first 62 days, so in effect it is a new station.
   - `last_reported` is useless as a freshness signal (median age 10 h; it changes with only 2.4 % of bike-count
     changes). The feed's `_is_connected` flag is not logged.
7. **Things that do *not* help** (both windows): median instead of mean (+6–7 % MAE), a hierarchical prior
   (no change), longer windows or no decay (worse), and the "same weekday last week" baseline (+24–29 %).
   Neighbour-slot smoothing does nothing for bikes MAE but gives a small, very consistent 1–2 % Brier gain.

The production code matches the spec, with only minor documentation drift (§3.12). The published `mon.json` is
reproduced exactly from raw data by the production code (0 of 33,792 cells differ). No correctness bug was found in
the math. The issues are statistical choices plus one data-hygiene gap (the 0/0 stations).

---

## 2. Data audit (task A)

Source: `analysis/02_audit.py` → `analysis/out/audit.txt`. Supporting files: `analysis/out/signal.txt`,
`analysis/stuck_runs.csv` and `analysis/unusable_spells.csv`.

### 2.1 Volume, duplicates and ordering

| Check | Result |
|---|---|
| Rows | 2,215,752 (88 stations × 25,179 polls; every poll has all 88 stations) |
| Malformed lines | 0 |
| Duplicate `(station_id, ts)` | 0 within files, 0 across files |
| Out-of-order polls inside a file | 0 |
| `ts` outside its file's UTC day | 0 |

Per-file dedupe is therefore sufficient today. `ts` is the feed's `last_updated`, not the poll time. If the
operator's feed ever stalls, repeated `last_updated` values would be deduped, which is the right behaviour.

### 2.2 Polling cadence and gaps inside days

- Gap between consecutive polls: median 300 s, 5th–95th percentile 273–326 s, 99th percentile 359 s.
  The feed timestamp lags the `*/5` cron by about 16–22 s.
- There are 12 gaps over 10 min (5.7 h in total), 5 over 15 min and 2 over 30 min:
  - **2026-09-29 00:40 → 03:24 local (165 min)**, at night.
  - **2026-11-03 00:20 → 01:11 (51 min)**.
  - Clusters of 10–16 min gaps on the evenings of 2026-10-05 and 2026-10-08 (17:30–19:50), probably job or
    operator-feed hiccups.
- Polls per local day: median 288. Partial days are 2026-09-11 (32 polls, from 21:20 local, a Friday) and
  2026-12-08 (139). Only 2026-09-29 (256) and 2026-11-03 (279) are low among the full days.
- **Polls per 15-min slot** on full days: 3 polls in 85 % of slot-days, 2 in 7 %, 4 in 7 %, and 1 in 6 cells.
  Only 12 of 8,352 slot-days have no poll (the two night outages). Each daily slot value is therefore a mean of
  about 3 observations, and `p_empty` per day-slot can only take the values 0, ⅓, ½, ⅔ or 1.

### 2.3 DST

On 2026-10-25 (25 h day), slots 8–11 (02:00–03:00) received 6, 7, 5 and 6 polls, because two clock-hours were
averaged into the same slots. This is as designed and harmless: it is a Sunday at night. The spring transition
(2027-03-28) will simply have no slots 8–11, which the code handles (null for that date only).

### 2.4 Stations, capacity and installed/renting

- **The station set is stable:** 88 stations in every poll and in all 89 `station_information` snapshots, with
  **no capacity changes**. Total capacity is 1,746 docks.
- 0.97 % of rows are unusable (not installed or not renting). Long spells:

  | Station | Spell | Length |
  |---|---|---|
  | 38 | 2026-09-11 → 2026-11-13 | 1,504 h (62.7 days, so in effect a new station from 13 Nov) |
  | 38 | 2026-11-14 | another 53 h |
  | 1 | 2026-11-13 | 26 h |
  | 42 | 2026-10-04 | 25 h |
  | 87 | 2026-09-14 | 23 h |

  Of 997 spells, 19 last over 1 h and 4 over 24 h.
- **Capacity consistency.** `capacity − bikes − docks − bikes_disabled − docks_disabled = 0` in 97.4 % of usable
  rows (`bikes + docks = capacity` in 94.9 %). Systematic exceptions:
  - **Station 9:** capacity 26, but `bikes + docks` never exceeds **19** (mode 19). Seven docks are missing
    without being reported as disabled.
  - **Station 87:** capacity 20, but `bikes + docks` is usually **14** (mean slack 4.3).
  - **Station 3:** **756 polls (~63 h, 16–19 Oct) of `bikes = 0, docks = 0` while installed and renting.**
  - **Station 37:** 26 such polls.

  These 0/0 polls count as *both* `p_empty = 1` and `p_full = 1` in production.
- Disabled vehicles and docks are rare: `bikes_disabled > 0` in 0.8 % of rows and `docks_disabled > 0` in 1.8 %.
  No row has bikes or docks above capacity.

### 2.5 Stuck values, dead sensors and staleness

- 11 stations have an unchanged `(bikes, docks)` for ≥ 24 h, and 1 for ≥ 72 h. Most are **genuinely quiet winter
  stations**, not dead sensors. For example, station 71 changes 0–9 times per day in late Nov/Dec. Two runs look
  broken:
  - **Station 37** at 0 bikes / 1 dock for 87 h (11–15 Sep).
  - **Station 3** at 0/0 for 63 h (above).
- **`last_reported` is not a freshness signal in this feed.** The age `ts − last_reported` has median 10.2 h and
  95th percentile 24.6 h. Of 410,906 poll-to-poll changes in bikes or docks, only 9,945 (2.4 %) coincide with a
  change in `last_reported`. In the live feed checked today, the median age is 6.5 h at stations that are clearly
  active.
- **Ignored GBFS fields.** The live v3 feed also carries `vehicle_types_available` (always only `mechanical`, so
  ignoring it is fine for now) and the operator extension **`_is_connected`**, which the logger does not store.
  `_is_connected` is the natural way to detect dead stations like 3 and 37. `station_information` has `_is_bonus`
  and `_has_overflow`, both false everywhere. `system_information` says the system is open 24/7.

### 2.6 Seasonal and regime shifts (Sep → Dec)

| Week (Mon–Sun) | Mean docked bikes | Max docked | Mean # empty stations | Mean # full stations | Activity Σ\|Δbikes\|/day | ≥5-bike jumps/day |
|---|---|---|---|---|---|---|
| 14–20 Sep | 777 | 840 | 10.0 | 8.1 | 6,656 | 44 |
| 28 Sep–4 Oct | 747 | 831 | 11.6 | 6.6 | 8,433 | 75 |
| 12–18 Oct | 703 | 815 | 14.1 | 7.1 | 8,474 | 82 |
| 26 Oct–1 Nov | 761 | 815 | 7.4 | 4.4 | 6,693 | 48 |
| 9–15 Nov | 761 | 806 | 5.8 | 3.7 | 4,243 | 26 |
| 23–29 Nov | 795 | **863** | 5.5 | 3.8 | 3,961 | 26 |
| 30 Nov–6 Dec | 841 | 877 | 4.1 | 4.6 | 4,253 | 27 |

- Ridership (the activity proxy) roughly **halves** from Oct to Dec.
- The maximum number of docked bikes stepped up by about 60–70 in the week of 23 Nov. Either bikes were added to
  the fleet or bikes came back from the depot.
- System daytime `p_empty` fell from 0.095 (first 4 weeks) to 0.058 (last 4 weeks), and `p_full` from 0.053 to
  0.034.
- At station level, comparing weekdays in the first 4 weeks with the last 4, 36 of 87 stations shifted their mean
  daytime bikes by more than 3.

A profile with a long memory therefore over-predicts emptiness in December.

### 2.7 Rebalancing and truck jumps

There are 4,060 changes of ≥ 5 bikes between consecutive polls (≤ 10 min apart), or **45.6 per day**. Most are
5–8 bikes, and they reach 19. They peak at 7–9 h and 14–16 h, the same hours as commuter bursts, so they mix
rebalancing trucks and real group demand. There are fewer since November (about 26 per day). Rebalancing makes
station levels less predictable from history and is a known reason why live nowcasting beats profiles (§5).

### 2.8 Weekday and weekend structure (from `05_signal.py`)

- Mean |weekday deviation from the Mon–Fri mean| is about 1.0 bike for Tue–Thu at every hour, which is roughly the
  noise floor. It is **1.6–1.8 for Monday 06–09 h** and **1.5–1.8 for Friday 17–21 h**.
- Odd-week vs even-week reliability:

  | Difference | Split-half r |
  |---|---|
  | Monday deviation | 0.40 |
  | Friday deviation | 0.28 |
  | Tuesday / Wednesday / Thursday deviation | 0.18 / 0.24 / 0.11 |
  | Saturday − Sunday | 0.43 |
  | Weekday − weekend | 0.58 |

---

## 3. Methodology issues

Severity: **High** = changes what users see in a meaningful way. **Medium** = measurable error. **Low** =
hygiene or documentation.

### 3.1 The shrinkage constant K = 2 is an order of magnitude too small. Severity: High

- **Evidence.** Production's `n` is a sum of decay weights: 3.2–4.0 per day type with 8 weeks of data, which is why
  `days_used` reads 3.2–4.0. With K = 2, the day type's own mean carries 62–66 % of the weight.
- **Variance decomposition over all 61 non-holiday weekdays** (bikes, per station-slot):

  | Component | Value |
  |---|---|
  | Within-day-type SD | σ = 5.07 |
  | SD of the five weekday means | 1.63 |
  | Of which noise (σ/√n̄, n̄ ≈ 12) | 1.46 |
  | True between-weekday SD | τ ≈ 0.73 |
  | Empirical-Bayes K = σ²/τ² | ≈ 48 days |

  Recomputed inside each backtest window, K is 37 for bikes, 36 for docks, 39 for `p_empty` and 90–675 for `p_full`.
- **Backtest** (§4.2): MAE / empty-Brier relative to production, for the Dec window and the Oct–Nov window:

  | K | Dec window | Oct–Nov window |
  |---|---|---|
  | 0 | +2.8 / +8.4 % | +2.9 / +8.8 % |
  | 1 | +0.9 / +2.6 % | +0.9 / +2.7 % |
  | 4 | −0.7 / −2.1 % | −0.7 / −2.1 % |
  | 8 | −1.2 / −3.2 % | −1.0 / −3.3 % |
  | 16–32 or EB | −1.4 / −3.4 % | −1.1 / −3.5 % |

  Fully pooled weekday/weekend (K = ∞) is as good as K = 32.
- **Fix.** Quick win: set `SHRINK_PRIOR_WEIGHT = 8` (conservative) or 16. Better: estimate K per field from the
  window each night (σ²/τ², as in `eb_K()` in `04_backtest.py`) and convert it to weight units. The spec's own
  2026-09 note ("pooling wins with little data") already pointed this way. With 11 days, pooling won, and it still
  wins with 12 weeks.

### 3.2 Probabilities are over-confident and uncalibrated. Severity: High

- **Evidence** (`04_backtest.py` calibration table, Dec window; the Oct–Nov window looks the same):

  | Production `p_empty` | Cells | Observed empty share |
  |---|---|---|
  | ≤ 0.05 | 106 k | 0.021 |
  | 0.1–0.2 | 24 k | 0.077 |
  | 0.2–0.3 | 12 k | 0.112 |
  | 0.3–0.4 | 5.8 k | 0.154 |
  | 0.5–0.6 | 2.1 k | 0.321 |
  | 0.6–0.8 | 2.1 k | 0.419 |
  | 0.8–1.0 | 0.3 k | 0.604 |

- `p_full` is the same: predicted 0.6–0.8 → observed 0.28.
- Brier scores: `p_empty` 0.0503 against 0.0496 for a constant base rate, and `p_full` 0.0398 against 0.0396. That
  is negative skill against a constant. (The constant uses the test-period mean, so this comparison slightly
  favours the constant.)
- In frontend colour bands, "likely empty" (≥ 0.6) is empty only 44 % (Dec) or 49 % (Oct–Nov) of the time.
- **Why.** Each cell's probability is the mean of about 3.5 weighted days of 2–4 polls each, then averaged with only
  K = 2 of prior. Picking cells *because* their estimate is high selects noise (regression to the mean). The
  downward trend in emptiness (§2.6) adds a bias on top.
- **Impact.** The map paints too many stations red or orange. The trip planner computes `1 − p_empty` and
  `1 − p_full` and multiplies them (`frontend/src/trip/plan.ts:91–120`), so it rejects good stations and
  over-states failure risk.
- **Fix.**
  1. A larger K (§3.1) alone gives −3 to −5 % Brier.
  2. Add a **monotone recalibration map**, `p → observed rate` in 20 bins (or isotonic), fitted on the last
     3–4 weeks of "profile vs outcome" pairs in the nightly job. With a leave-one-day-out fit in the backtest, the
     Brier score drops from 0.0503 to 0.0450 (−10.5 %), and from 0.0619 to 0.0549 (−11 %) in the Oct–Nov window.
     This is the biggest single gain available for the probabilities.
  3. Smooth `p` over ±1–2 slots: −1.2 to −1.8 % Brier, consistent on 15–18 of 21 days.

### 3.3 Seasonal drift: half-life and level. Severity: Medium–High

- **Evidence.** In the backtest, bikes MAE / empty-Brier relative to production, Dec window (Oct–Nov window in
  brackets):

  | Change | Dec window | (Oct–Nov window) |
  |---|---|---|
  | Half-life 14 | −1.0 / −2.2 % | (−1.0 / −1.8 %) |
  | Half-life 7 | −2.7 / −3.4 % | (−2.9 / −3.9 %) |
  | Half-life 35 | +1.1 / +2.9 % | (+1.0 / +1.9 %) |
  | Half-life ∞ | +3.5 / +10.0 % | (+2.8 / +5.7 %) |
  | Shift each station by half its last-7-days mean minus its window mean | −4.8 / −4.3 % | (−3.5 / −4.5 %) |

- **Caveat.** Both test windows lie in a monotone autumn → winter trend, with a fleet and level change in late
  November. In a stable season (summer), a short half-life costs variance. The gain from the level correction is
  concentrated after 25 Nov (per-day table in `analysis/out/backtest_per_day.csv`). On 17–23 Nov it is slightly
  worse on several days.
- **Fix.** Moderate the half-life to 14 d and add a damped (×0.5) per-station level correction from the last
  7 days. The level correction is a cheap stand-in for a proper trend term. Re-check in spring, when the trend
  reverses.

### 3.4 Day-type definition. Severity: Medium (handled mostly by K)

- Tue/Wed/Thu are statistically interchangeable (§2.8). Pooling Tue–Thu with K = 4 gives −1.4 / −2.6 % (Dec) and
  −1.5 / −3.2 % (Oct–Nov). This is about the same as simply using a large K. Pooling Mon–Thu is worse than pooling
  Tue–Thu, consistent with a real Monday-morning effect.
- Real day-of-week signal is concentrated in **Monday 06–10 h** (bikes still where weekend trips left them) and
  **Friday afternoon and evening**. Saturday vs Sunday is moderately real (r = 0.43).
- **Fix.** Keep the 7 day types in the contract (the frontend needs them), but let the data decide the shrinkage
  (EB K). That automatically lets the stronger Mon and Fri deviations through more than Tue–Thu, especially if K is
  estimated per day type. Smoothing the day-type offset over ±1 h gives no MAE gain (−0.04 %) and only a Brier gain
  similar to smoothing the final profile.

### 3.5 Holidays, bridge days, school breaks and events. Severity: Medium (untested, upcoming risk)

- The window had **no weekday public holiday**: 31 Oct and 1 Nov fell on a weekend. The holiday → Sunday prior has
  never been tested on a weekday.
- The next three weeks are the riskiest of the year:
  - 25 Dec (Fri) and 1 Jan (Fri) are holidays and will be predicted as Sunday, which is reasonable.
  - **24 Dec, 28–31 Dec and the school/university Christmas break** will be predicted as ordinary weekdays,
    although commuter flows will be much weaker. The University of Ljubljana calendar lists 25 Dec – 3 Jan as a
    break.
  - After New Year, those low days will also pull down the Mon–Fri profiles for weeks.
- Autumn school break (26–30 Oct 2026, per the gov.si calendar; snippet not verified in full): errors on 27–29 Oct
  were not unusual. Fri 30 Oct, the bridge into a holiday weekend, was the worst weekday in that window
  (MAE 4.99 vs about 4.2 typical).
- **Fix.** Add an optional calendar of "reduced weekdays" (24 Dec, 27 Dec – 2 Jan, bridge Fridays, school-break
  weeks). Map these days to their own type (prior = Saturday or a pooled weekday at low weight) and **exclude them
  from the weekday profiles**. A cheaper rule: exclude 24 Dec – 6 Jan from the weekday training set.

### 3.6 Point estimate vs uncertainty; mean vs median. Severity: Medium (UX)

- The day-to-day SD of 5.1 bikes at a station-slot dwarfs most weekday differences. "Typically N bikes" hides this.
  The median is worse than the mean (+6–7 % MAE in both windows) because the daily values are already averages and
  the error metric is about expected levels. Keep the mean.
- **Fix.** Publish a spread, for example the 25th/75th percentile of the daily slot values across the shrunk
  window, or ±1 σ. Show "usually 3–11 bikes". Use `P(bikes ≥ 1)` (the calibrated `1 − p_empty`) as the headline
  number, which the panel already does.

### 3.7 Dead or inconsistent stations. Severity: Low–Medium

- Polls with `bikes = 0 ∧ docks = 0` (station 3: 756 polls; station 37: 26) are counted as empty *and* full.
  `bikes + docks + disabled` far below capacity (station 9: 7 docks missing all the time; station 87 often 6) makes
  `meta.capacity` misleading in the panel ("Capacity 26").
- **Fix.**
  - In `SlotAccumulator`, treat `bikes + docks == 0` as unusable, along with
    `is_installed and is_renting` false.
  - Log `_is_connected` and treat `false` as unusable.
  - Publish an "effective capacity": the 95th percentile of `bikes + docks + disabled` over the window.

### 3.8 New or long-absent stations; `days_used`. Severity: Low–Medium

- `days_used` is system-wide (spec, by design). Station 38 had no usable data for 62 days but would have shown the
  same `days_used` as everyone else. A station that returns from a long outage gets an over-confident own estimate
  after 1–2 days, because K = 2 lets a single day dominate.
- **Fix.** Add a per-station `days_used` (additive, v1-compatible). With a large K, a new station automatically
  starts from its group prior. Consider a fallback to nearby stations' pooled profile when a station has no data.

### 3.9 Window length. Severity: Low

With a 21-day half-life, the 56-day window hardly matters: windows of 42 / 70 days change MAE by −0.6 / +0.3 %
(Dec). Fourteen days is too short (+1.2 % MAE, +8 % full-Brier). With a 14-day half-life, a 42-day window is enough
(the weight at 42 days is 0.125). A 70-day window without decay is clearly worse (+4.4 %).

### 3.10 Poll weighting and DST. Severity: Low

Each day-slot is averaged once per day, regardless of whether it had 2, 3, 4 or 7 polls. This is fine: 85 % of
slot-days have 3 polls. The double DST hour is irrelevant at night.

### 3.11 Bikes and docks averaged separately. Severity: none

Predicted `bikes + docks` vs actual: mean −0.06, MAE 0.10. Because the mean is linear, separate averaging stays
consistent. The remaining gap is disabled docks plus the 0/0 polls.

### 3.12 Code vs spec

| Item | Code | Spec | Verdict |
|---|---|---|---|
| Group priors (holiday days in the weekend prior, never in the weekday prior; holiday prior = final Sunday) | ✔ | ✔ | Match |
| Dedupe per file, unusable polls dropped, today excluded, 57 UTC files read | ✔ | ✔ | Match |
| Shrink fallbacks (n = 0 → prior; no prior → own) | ✔ | ✔ | Match |
| "`days_used` … saturates near 4.3 at 8 weeks" | Σ weights = **3.2–4.0** (published meta: 3.2–4.0) | 4.3 | Doc drift. Also, Σw is not an effective sample size: the Kish n_eff of the 8 weights is 6.3. |
| "`bikes + docks` ≈ capacity minus disabled" | Not true for stations 9 and 87, or for 0/0 polls | — | Data, not code (§3.7) |
| Research note: "historical day/hour average matches ARIMA, deep learning and foundation models (12–24 h)" | — | Cites arXiv 2504.03725 | **Overstated.** In that paper, on the *station-availability* dataset (Vienna), Historical Average RMSE was 7.04 against 5.67 for TimeGPT and 6.20 for AutoARIMA at 24 h. Seasonal Naive only matched TimeGPT at 24 h on the NYC *flow* dataset (verified on the arXiv HTML page). |

Published output reproduces exactly: rebuilding `mon.json` for 2026-12-08 locally with the production functions gives
0 of 33,792 differing cells and `days_used` 4.0 = 4.0.

### 3.13 Weather. Severity: Medium (not tested here)

Ridership halves from Oct to Dec, and rain days are known to cut usage sharply (the spec's 17 Sep observation).
Weather was not backtested here: no weather data was fetched, to keep this review offline. The literature (§5)
reports weather as a useful covariate for demand, much less so for availability, which matches the spec's note. A
weather adjustment is still worth trying as a *same-day* multiplier on the deviation from the profile, after the
nowcast (§3.14).

### 3.14 Not using the live feed for near-term questions. Severity: High for the trip planner

See §4.6. For any query within a few hours of now, the live `station_status` (which the frontend can fetch) is far
more informative than the profile.

---

## 4. Backtest (task C)

### 4.1 Setup and exact commands

- **Download (read-only, key auth fetched by the CLI, key never printed):**
  ```
  az storage blob download-batch --account-name bicikeljlcarkdmfjp24i -s bicikelj --pattern 'status/*' --auth-mode key -d <scratch>/raw
  az storage blob download-batch --account-name bicikeljlcarkdmfjp24i -s bicikelj --pattern 'station_information/*' --auth-mode key -d <scratch>/raw
  ```
  Result: 89 + 89 files, 383 MB.
- **Pipeline:** `analysis/run_all.sh`. It uses a venv with numpy, pandas, pyarrow and holidays==0.105 (the same
  `holidays` version as `uv.lock`). It imports production code from `backend/src` via `BICIKELJ_SRC`, and all
  Python runs with `-I`.
  - `03_daily.py` feeds every UTC file through the **production `SlotAccumulator`** (same per-file dedupe and
    usability filter) and stores dense arrays `V[field, station, day, slot]`.
  - `04_backtest.py` contains a vectorised re-implementation of `build_profiles`. It is **checked against
    production `build_profiles()` on three build dates (max abs diff 7×10⁻¹⁵)**, so "PROD" below is the true
    production recipe.
- **Leave-future-out.** For each test day D, profiles are built with build date D (days D−56 … D−1, exactly what the
  02:30 job would publish that morning) and scored against D's actual day-slot values for D's day type.
  - Main window: **21 days, 2026-11-17 → 2026-12-07**.
  - Robustness window (`TEST_END_OFFSET=21`): **19 days, 2026-10-27 → 2026-11-16** (the 31 Oct / 1 Nov holidays
    are skipped). This window had only 46–66 days of history.
- **Metrics** over all station × slot cells with an actual value (about 8,400 cells per day):
  - Bikes MAE and RMSE.
  - Brier scores for `p_empty` / `p_full` against that day's slot fraction of empty (full) polls. The irreducible
    poll-level part is omitted, so these Briers are smaller than per-poll Briers.
  - Differences are paired by day. "SE" is the standard error of the mean daily difference, and "days better"
    counts days where the variant beat production.

### 4.2 Main results: Dec window (21 days)

Production: **bikes MAE 4.301, RMSE 5.289, empty-Brier 0.0503, full-Brier 0.0398.**

| Variant | Bikes MAE | ΔMAE % (±SE) | Days better | ΔEmpty-Brier % (±SE) | ΔFull-Brier % |
|---|---|---|---|---|---|
| **Baselines** | | | | | |
| Station-slot mean, all days, no decay | 4.484 | +4.3 (0.7) | 3 | +1.4 (1.0) | −1.6 |
| Same weekday last week | 5.538 | +28.8 (1.9) | 0 | +73.6 | +80.0 |
| Yesterday (same slot) | 4.179 | −2.8 (3.7) | 10 | +67.1 | +66.4 |
| Day-of-week mean, no decay, K = 0 | 4.502 | +4.7 (0.7) | 1 | +14.6 | +8.6 |
| Weekday/weekend pooled only (K = ∞) | 4.242 | −1.4 (0.6) | 16 | −3.1 (0.7) | −3.7 |
| **Shrinkage K** | | | | | |
| K = 0 / 1 | 4.421 / 4.338 | +2.8 / +0.9 | 1 / 2 | +8.4 / +2.6 | +7.4 / +2.3 |
| K = 4 | 4.269 | −0.7 (0.15) | 19 | −2.1 (0.2) | −2.0 |
| K = 8 | 4.250 | −1.2 (0.3) | 18 | −3.2 (0.3) | −3.2 |
| K = 16 / 32 | 4.243 / 4.241 | −1.3 / −1.4 | 17 / 16 | −3.5 / −3.4 | −3.6 / −3.8 |
| K = EB (σ²/τ², per field) | 4.241 | −1.4 (0.5) | 16 | −3.4 (0.6) | −3.7 |
| **Recency / window** | | | | | |
| Half-life 7 / 14 | 4.184 / 4.259 | −2.7 / −1.0 | 15 / 15 | −3.4 / −2.2 | +0.6 / −0.4 |
| Half-life 35 / 70 / ∞ | 4.348 / 4.395 / 4.451 | +1.1 / +2.2 / +3.5 | 6 / 5 / 4 | +2.9 / +6.0 / +10.0 | +1.1 / +2.6 / +4.8 |
| Window 14 / 28 / 42 / 70 | 4.351 / 4.277 / 4.276 / 4.312 | +1.2 / −0.5 / −0.6 / +0.3 | 9 / 12 / 15 / 7 | +3.1 / −1.1 / −0.9 / +0.1 | +8.3 / +2.5 / +0.6 / +0.2 |
| Level correction from last 7 days (×1 / ×0.5) | 4.181 / 4.097 | −2.8 (2.0) / **−4.8 (1.1)** | 13 / 16 | −5.9 / −4.3 | +0.2 / −1.0 |
| **Day-type pooling** | | | | | |
| Pool Tue–Thu (K = 2) | 4.255 | −1.1 (0.4) | 8 | −1.4 | −1.4 |
| Pool Tue–Thu, K = 4 | 4.239 | −1.4 (0.4) | 18 | −2.6 | −2.6 |
| Pool Mon–Thu | 4.273 | −0.6 | 10 | −1.1 | −2.3 |
| **Smoothing / estimators** | | | | | |
| Final smoothing ±1 / ±2 slots | 4.299 / 4.299 | −0.04 / −0.05 | 18 / 17 | −1.2 / −1.8 | −0.8 / −1.2 |
| Day-type offset smoothed ±4 slots | 4.299 | −0.04 | 16 | −1.3 | −1.0 |
| Median (unweighted) / median K = 8 | 4.602 / 4.551 | +7.0 / +5.8 | 0 / 1 | +12.4 / +10.4 | +4.8 / +3.6 |
| Hierarchical prior (group → all days) | 4.299 | −0.04 | 11 | −0.4 | −0.3 |
| **Combinations** | | | | | |
| K = EB, half-life 14 | 4.191 | −2.5 (0.7) | 15 | −4.6 | −3.7 |
| K = EB, half-life 14, final ±1 | 4.190 | −2.6 (0.7) | 15 | −5.3 | −4.2 |
| K = EB, half-life 10 | 4.150 | −3.5 (1.1) | 16 | −4.8 | −2.9 |
| K = EB, half-life 7 | 4.108 | −4.5 (1.5) | 16 | −3.7 | −1.1 |
| **K = EB, half-life 21, level ×0.5** | **4.048** | **−5.9 (1.2)** | **18** | **−7.1 (0.8)** | **−4.4** |
| K = EB, half-life 14, level ×0.5 | 4.047 | −5.9 (1.5) | 14 | −7.2 | −3.6 |
| K = 8, half-life 14 | 4.202 | −2.3 (0.6) | 17 | −4.7 | −3.4 |
| **Look-ahead** | | | | | |
| Production built 6 days before target | 4.389 | +2.1 (0.3) | 2 | +2.5 | +1.8 |

Per day type (bikes MAE), production vs K = EB:

| | Mon | Tue | Wed | Thu | Fri | Sat | Sun |
|---|---|---|---|---|---|---|---|
| Production | 4.17 | 4.07 | 4.17 | 4.55 | 4.56 | 4.29 | 4.30 |
| K = EB | 4.20 | 4.02 | 4.11 | 4.38 | 4.51 | 4.31 | 4.16 |

The day-of-week detail helps a little on Monday and Saturday, and hurts on Thursday and Sunday.

### 4.3 Robustness window (2026-10-27 → 11-16, 19 days)

Production: MAE 4.359, empty-Brier 0.0619, full-Brier 0.0443. The same ranking holds:

| Variant | ΔMAE % | ΔEmpty-Brier % | ΔFull-Brier % |
|---|---|---|---|
| K = 8 | −1.0 | −3.3 | −4.0 |
| K = EB | −1.1 | −3.5 | −4.8 |
| Half-life 7 / 14 | −2.9 / −1.0 | −3.9 / −1.8 | −5.3 / −2.5 |
| Level correction ×0.5 | −3.5 | −4.5 | −5.1 |
| K = EB, half-life 14, final ±1 | −2.0 | −5.2 | −6.6 |
| **K = EB, half-life 21, level ×0.5** | **−4.0** | **−7.2** | **−9.1** |
| Median | +6.7 | +15.5 | +9.4 |
| Same weekday last week | +24.3 | +67.8 | +67.3 |

### 4.4 Probability calibration (production, Dec window)

| | Brier raw | After recalibration (leave-one-day-out, 20 bins) | Constant base rate |
|---|---|---|---|
| `p_empty`, Dec | 0.0503 | **0.0450** | 0.0496 |
| `p_full`, Dec | 0.0398 | **0.0380** | 0.0396 |
| `p_empty`, Oct–Nov | 0.0619 | **0.0549** | 0.0641 |
| `p_full`, Oct–Nov | 0.0443 | **0.0394** | 0.0411 |

The recalibration map is close to `p_cal ≈ 0.55·p` above p = 0.2 (0.24 → 0.11, 0.45 → 0.23, 0.68 → 0.42) and lifts
the lowest bin (0.009 → 0.021). The colour bands as published, by observed empty share:

| Band | Dec window | Oct–Nov window |
|---|---|---|
| [0, 0.1) | 0.027 | 0.029 |
| [0.1, 0.3) | 0.088 | 0.100 |
| [0.3, 0.6) | 0.21 | 0.22 |
| ≥ 0.6 | 0.44 | 0.49 |

### 4.5 How much is noise versus signal?

| | Value |
|---|---|
| Within-day-type, day-to-day SD of bikes per station-slot | 5.07 |
| True between-weekday SD | 0.73 |
| Split-half reliability of the weekday deviations | 0.42 |
| Expected MAE of a *perfect* typical profile (≈ 0.8σ under normality; σ includes some drift) | ≈ 3.8–4.0 |

Production's 4.30 and the best variant's 4.05 are close to that floor. **The profile cannot get much better. Only
conditioning on the current day (live data, weather) can.**

### 4.6 Nowcasting: profile + live feed

This predicts slot t from the value observed h earlier on the same day. "Blend" = profile(t) + α·(live − profile at
t−h), with α fitted leave-one-day-out. For empty-probability, the table of observed `P(empty)` by (live-bikes bucket
0…6+, profile decile) is also fitted leave-one-day-out.

| Lead | α | MAE profile | MAE persistence | MAE blend | Brier empty, profile | Brier empty, nowcast |
|---|---|---|---|---|---|---|
| 15 min | 0.99 | 4.30 | **0.39** | 0.47 | 0.050 | **0.014** |
| 30 min | 0.97 | 4.30 | **0.66** | 0.77 | 0.050 | **0.021** |
| 1 h | 0.93 | 4.30 | **1.07** | 1.18 | 0.050 | **0.028** |
| 2 h | 0.87 | 4.30 | 1.67 | 1.69 | 0.050 | **0.035** |
| 4 h | 0.78 | 4.30 | 2.55 | **2.35** | 0.050 | **0.040** |
| 8 h | 0.65 | 4.30 | 3.70 | **3.04** | 0.050 | **0.044** |

The Oct–Nov window gives the same picture: 15 min 0.49, 1 h 1.32, 4 h blend 2.70, 8 h blend 3.39 vs profile 4.36.

- **Persistence wins up to about 2 h. The blend wins after that, and it still beats the profile by about 30 % at
  8 h.**
- The decay of α (about e^(−h/19 h)) gives a ready-made formula:
  `forecast(t) = profile(t) + (live_now − profile(now)) · 0.986^(h/15 min)`.

### 4.7 Caveats

- Only about 12 weeks of data, all in one monotone season. Two test windows of about 3 weeks each, with daily
  errors correlated across stations, give an effective sample of about 40 days.
- SEs of ±0.3–1.5 % mean that differences under about 1 % are not reliable. The *direction* of the K,
  calibration, level and nowcast findings is consistent across both windows and on most individual days.
- The recalibration and nowcast tables were fitted leave-one-day-out *within* the test window, using a few future
  days. In production, fit them on a trailing window. The expected gain is somewhat smaller.
- Scoring uses day-slot means of about 3 polls as the truth, which adds noise equally to all variants.

---

## 5. How others do it (task D)

"Verified" = I read the cited statement on the primary page in this session. "Search only" = taken from search
result snippets or abstracts, not checked in full text.

### 5.1 Google

- **Popular times / live busyness** (verified):
  - Built from aggregated, anonymised Location History. "We began favoring more recent data from the previous four
    to six weeks."
  - Sparse cases are hidden: "if our systems don't have enough information … we don't publish it".
  - Live busyness is overlaid on the typical curve, and sudden deviations are shown as "Live".
  - Source: <https://blog.google/products/maps/maps101-popular-times-and-live-busyness-information/>.
- **Traffic** (verified):
  - Historical patterns, "prioritizing historical traffic patterns from the last two to four weeks".
  - "We then combine this database of historical traffic patterns with live traffic conditions", using ML.
  - Source: <https://blog.google/products-and-platforms/products/maps/google-maps-101-how-ai-helps-predict-traffic-and-determine-routes/>.
  - Takeaway for us: a **short recency window plus a live overlay**, which is what §4.3 and §4.6 found empirically.
- **Bike share in Google Maps** (search only):
  - Google shows *real-time* bikes and docks from operators' GBFS feeds (initially via ITO World, from 2019). There
    is no public statement that it shows *predicted* availability.
  - Google also holds a patent on predicting availability of shared vehicles and docks by time and location
    (US12236359B2); I do not know if it is used.
  - Sources: <https://blog.google/products/maps/real-time-bikeshare-information-google-map/>,
    <https://developers.google.com/micromobility/guides>, <https://patents.google.com/patent/US12236359>.

### 5.2 Operators and apps

- **Bicing (Barcelona)** (verified, press release 2022-06-20):
  - Announced a predictive feature showing availability "within 15 or 30 minutes", presented as high, medium or low
    probability.
  - It uses the station's history, weather and rebalancing-truck routes. Launch "this autumn"; I did not confirm it
    is live.
  - Source: <https://bsmsa.cat/en/press_releases/bicing-incorporates-service-predict-availability-bicycles-and-drop-points>.
  - Note the design: **short horizon, categorical, live-conditioned**.
- **Citi Bike / Lyft** (search only):
  - The rider app shows real-time bikes and docks.
  - Lyft's forecasts of dock supply and demand feed an internal rebalancing tool ("AirControl"), not riders.
  - Sources: <https://www.lyft.com/blog/posts/the-math-that-ensures-you-always-get-a-citi-bike-when-you-want-it>,
    <https://help.citibikenyc.com/hc/en-us/articles/14848789001101-What-do-I-need-to-know-about-using-the-app>.
- **Vélib', Santander Cycles, Nextbike, Citymapper, Transit:** I found no primary source that any of them shows
  rider-facing *typical* or *predicted* availability. Several third-party and student projects do (e.g. Vélib
  predictors on GitHub), and an Imperial College project integrated Poisson-mixture predictions into a London
  journey planner (<https://www.doc.ic.ac.uk/teaching/distinguished-projects/2013/z.he.pdf>, search only). Treat
  this as "not found", not as "does not exist".
- **TransitScreen / Capital Bikeshare** (search only): estimated the chance that a station's count would rise or fall
  within 5 minutes, smoothed by hour, day and month (<https://mobilitylab.org/research/bike/from-rebalancing-to-dock-blocking-techies-hack-to-make-capital-bikeshare-even-more-user-friendly/>).

### 5.3 Academic literature

- **Froehlich, Neumann & Oliver**, IJCAI 2009, Barcelona Bicing, 13 weeks
  (<https://www.ijcai.org/Abstract/09/238>). The abstract is verified via search; the numbers are search only.
  - Compared last value, historic mean, historic trend and a Bayesian network.
  - A talk slide reports normalised error of about 2 for the Bayesian network, 3 for last value and historic trend,
    and **5 for the historic mean**: for near-term prediction, the current value dominates. The full PDF link
    returned 404.
- **Kaltenbrunner et al.**, "Urban cycles and mobility patterns", *Pervasive and Mobile Computing* 6(4), 2010,
  Bicing (<https://arxiv.org/abs/0810.4187>, search only). ARMA models on scraped station counts predict available
  bikes minutes to hours ahead.
- **Gast, Massonnet, Reijsbergen & Tribastone**, CIKM 2015, Vélib' (<https://hal.archives-ouvertes.fr/hal-01185840>,
  search only; the fetch was blocked).
  - Time-inhomogeneous queueing model producing *probabilistic* forecasts, scored with **proper scoring rules**.
  - Beats standard predictors for horizons up to a few hours.
  - The current bike count matters only up to a few hours ahead, beyond which history dominates. This is the same
    crossover we measure (§4.6).
- **Feng, Hillston & Reijsbergen** (2016–2017), London: moment-based probabilistic prediction that beats the
  queueing model (<https://www.pure.ed.ac.uk/ws/files/25345632/Feng_et_al_2016_Moment_Based_Probablitstic_Prediction.pdf>,
  search only).
- **Yang et al.**, "Mobility modeling and prediction in bike-sharing systems", MobiSys 2016, Hangzhou
  (<https://dx.doi.org/10.1145/2906388.2906408>, search only). Spatio-temporal mobility model; check-in/check-out
  prediction with an 85th-percentile relative error of about 0.6.
- **Chen et al.**, "Dynamic cluster-based over-demand prediction", UbiComp 2016, NYC/DC
  (<https://home.cse.ust.hk/~mxj/file/Ubicomp2016-paper136-bike.pdf>, search only). Predicts the *probability* that a
  cluster of stations runs empty or full, using Monte Carlo simulation. Pooling stations helps.
- **Vogel, Greiser & Mattfeld** (2011), Vienna Citybike (search only): clusters stations by activity pattern, with
  separate working-day and weekend patterns. This supports a weekday/weekend split as the main structure.
- **Graser** (2025), arXiv 2504.03725 (verified): station availability in Vienna, 1/12/24 h horizons.
  - Historical Average RMSE 7.04 vs TimeGPT 5.67 and AutoARIMA 6.20 at 24 h, so the history-only method is worse.
  - On NYC flows, TimeGPT "converges to the SeasonalNaive performance at 24 hours".
  - <https://arxiv.org/html/2504.03725v1>.
- **Gaussian processes and ML**, search only:
  - Censored-likelihood GP for shared-mobility demand (<https://arxiv.org/pdf/2001.07402.pdf>), which treats empty
    or full periods as censored demand.
  - Tree ensembles on Bay Area availability (<https://arxiv.org/pdf/2006.08352>): least error at a 15-min horizon.
  - A Capital Bikeshare blog finding a 4-week average "surprisingly competitive" with LightGBM
    (<https://towardsdatascience.com/lightgbm-vs-a-four-week-average-for-forecasting-bike-share-rentals/>).
  - A global LightGBM with station IDs beating per-station models for Divvy demand
    (<https://arxiv.org/html/2509.08214v1>).
  - Gradient boosting beating neural networks for Hubway availability at 20–60 min.

### 5.4 What this means for us

- **Inferred from the sources above plus our own numbers.**
  - A historical day-type × time-of-day profile is the standard "typical" layer.
  - It is expected to be clearly worse than live-conditioned models for horizons under a few hours (Froehlich,
    Gast; our §4.6).
  - It is near the best practical option for "what is this station usually like on a Tuesday at 8", because
    day-to-day noise dominates (our §4.5).
- **Where ML helps.** ML models (GBM, GP, LSTM) mainly help at short-to-medium horizons by combining the live state,
  recent trend, weather and calendar.
- **Gains reported for day-ahead station availability without live state are modest.** This is inferred, not
  verified: the papers report different metrics and horizons.
- **Probabilistic outputs.** The probabilistic literature (Gast, Feng, Chen) frames the rider question as
  `P(empty)`/`P(full)` at arrival time and evaluates it with proper scoring rules. That supports reporting Brier
  scores and calibration for our `p_empty`/`p_full`, and it is exactly where production is weakest today (§3.2).

---

## 6. Prioritised recommendations

### Quick wins (constants or small code changes)

| # | Change | Expected benefit (backtest, both windows) | Effort |
|---|---|---|---|
| Q1 | `SHRINK_PRIOR_WEIGHT` 2 → **8** (or 16) | −1.0 to −1.4 % MAE, −3 to −3.5 % empty-Brier, −3 to −5 % full-Brier; 16–18 of 21 days better | One constant, plus updating the golden test and the spec |
| Q2 | `HALF_LIFE_DAYS` 21 → **14** (and `WINDOW_DAYS` 56 → 42 is optional) | −1.0 % MAE, −2 % Brier alone; −2.5 % MAE / −4.6 % Brier together with Q1 | One constant. Re-check in spring. |
| Q3 | Treat `bikes + docks == 0` polls as unusable | Fixes station 3/37 phantom "empty and full" | 1 line plus a test |
| Q4 | Smooth `p_empty`/`p_full` over ±1 slot (`[1,2,1]` kernel) | −1.2 % empty-Brier, consistent (18 of 21 days) | A few lines |
| Q5 | Frontend: raise the colour thresholds or relabel ("≥ 0.6" → "often empty") until Q1/R1 are in | Honest UI; today "likely empty" means about 45 % | Copy and constants in `colors.ts` |
| Q6 | Fix spec/docs: `days_used` range 3.2–4.0, and correct the arXiv 2504.03725 claim | Accuracy of the docs | Minutes |

### Larger work

| # | Change | Expected benefit | Effort |
|---|---|---|---|
| R1 | **Live nowcast in the frontend/trip planner.** For departures within about 8 h, show `profile(t) + (live − profile(now))·0.986^(h/15 min)` for bikes. Use a small fitted table `P(empty | live bikes, profile p)` for chance-of-bike, or simply live persistence under 2 h. | MAE 4.3 → 0.4 (15 min), 1.1 (1 h), 2.4 (4 h); empty-Brier −72 % (15 min) to −13 % (8 h) | Medium: the frontend fetches the GBFS `station_status` (check CORS, or proxy it); publish α and the table from the nightly job |
| R2 | **Recalibrate probabilities nightly.** Fit isotonic or 20-bin maps `p → observed` on the last 21–28 days of (profile built on day D, outcome on D), and publish calibrated `p_empty`/`p_full`. | −10 to −11 % Brier; the colour bands then mean what they say | Medium: the job must rebuild past profiles (cheap: the data is already in memory) |
| R3 | **Data-driven K** (empirical Bayes per field, optionally per day type) instead of a constant | Same as Q1 or slightly better, and adapts as data grows | Small to medium |
| R4 | **Damped level/trend correction** (×0.5 of the last-7-days station mean minus the window mean) | −3.5 to −4.8 % MAE, −4 to −7 % Brier; combined with R3: −4 to −6 % MAE, −7 % empty-Brier | Small. Monitor it, because the gain is concentrated in regime-shift periods. |
| R5 | **Special-day calendar**: 24 Dec, 27 Dec – 2 Jan, bridge days, school breaks as reduced days, excluded from weekday training | Avoids badly wrong Christmas-week profiles and post-holiday contamination; not measurable yet | Small to medium; maintain dates yearly |
| R6 | **Data hygiene in the logger:** store `_is_connected`; publish effective capacity (95th percentile of bikes + docks + disabled) and per-station `days_used` | Correct capacity for stations 9 and 87; flag dead or new stations (38) | Small, additive to v1 |
| R7 | **Show uncertainty:** publish a per-slot spread (e.g. 25–75 % of daily values) and display "usually 3–11 bikes" | Honest given the 5-bike day-to-day SD | Medium (contract v1 additive plus UI) |
| R8 | **Build a permanent backtest job** (port `04_backtest.py`) that reports MAE, Brier and calibration weekly, so constants are retuned with evidence as the season changes | Protects against regressions; needed before summer | Medium |
| R9 | **Weather (later):** after R1, test a same-day multiplier on (profile − anchor) from Open-Meteo forecasts. Expect a small gain for availability, larger for ridership. | Unknown; literature suggests modest for availability | Medium |

**Suggested order:** Q3, Q1 + Q2 + Q4 (one PR with a re-run of this backtest), Q5/Q6, then R2 and R1 (the biggest
user-visible gains), then R5 before 24 Dec if possible, then R3/R4/R6–R8.

**Not recommended:** median estimator, longer windows or no decay, "same weekday last week", hierarchical prior.
Deep learning or GBM models for the *typical* layer are also not worth it at this data size: the day-to-day noise
floor leaves about 5–10 % of headroom.
