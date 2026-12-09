# Handoff: per-station K (2026-12-09)

> **Status (2026-12-09, later): done.** Implemented, tested, backtested and measured; see
> `docs/superpowers/specs/2026-12-09-per-station-k-design.md` for the result. What follows is the
> mid-way handoff, kept for the findings and the data notes. The detection-lag guess below (3–5 weeks)
> was too optimistic: about 6 weeks until half a new difference shows.

Branch `feat/per-station-k` (from `main` @ 14aa210). **Nothing is committed yet**: the code change is
in the working tree (`backend/src/bicikelj_log/typical.py`), this folder is new.

## Why

The shrinkage constant K is one number for the whole system (≈45 for bikes on 2026-12-08). Most
stations' day types really don't differ, so the estimate says "pool hard", and that flattens the few
stations whose day types do differ. Example: Masarykova DDC empties on Sunday evenings (~0.2 bikes at
22:00, vs 8–14 on Saturdays), but the published Sunday says 5.9, because with n ≈ 2.7 weighted Sundays
and K = 45 the Sunday's own data is only ~6 % of the published value.

Lowering K for everyone doesn't help (review §3.1 backtest: K = 8 costs ~0.2 % but only moves that
Sunday 5.9 → 4.7; K near 0 fixes it but costs ~4 % bikes MAE / ~12 % empty-Brier). Hence a K per
station, so stations with real differences keep them and the rest stay pooled.

## Decisions taken (with the user)

- **Option A**: estimate each station's K from the same 56-day window the nightly job already loads,
  pulled toward the system value. Rejected B (a 6+ month window just for K): slow to notice change,
  3× the data per night, and only ~3 months of logs exist (since 2026-09-11).
- The user wants work done end to end without question rounds once a direction is picked.

My calls (not discussed, change freely):
- K per **station × group (weekday / weekend) × field**. Weekend K comes from Sat-vs-Sun data (before,
  weekends reused the Mon–Fri K, never measured on weekends).
- Formula: `K_s = σ²_s / τ̂²`, `τ̂² = w·τ²_s + (1−w)·max(τ²_system,group, 0)`, clamped to [K_MIN, K_MAX].
  σ²_s is the station's own within-type noise. `w = STATION_K_WEIGHT = 0.5`, **a placeholder, not tuned**.
- Holidays still shrink toward Sunday with the **system** K (`profiles.k`), unchanged.
- Too little data for a station/group → the system K for that group, else the global fallback.
- `meta.json`: `k` / `k_by_field` unchanged (system Mon–Fri K, v1 readers); new top-level
  `station_k_weight`; each station gets `"k": {"weekday": …, "weekend": …}` (bikes K). The frontend's
  `api.ts` builds station objects field by field, so the extra field should be ignored (not verified).

## Done (uncommitted, in typical.py)

- `_variance_parts()` (σ², τ² per field), `_k()`, `empirical_k()` refactored onto them (same results).
- `station_k()`; `Recipe.station_k_weight` (default `STATION_K_WEIGHT`, `None` = one K as before);
  `GLOBAL_K` recipe = what was published 2026-12-08 (for the backtest).
- `ProfileSet.station_k`, `ProfileSet.station_k_weight`; `build_profiles` collects Sat/Sun samples too
  and shrinks each station/group with its own K.
- `meta_document` / `_station_meta` additions above.
- `pytest tests/test_typical.py`: 57 passed (existing tests only). The **full suite was not run**
  (the run was interrupted). `test_build_calibrated_applies_a_map_fitted_on_past_days_only` took 8.9 s;
  baseline on main not measured, so check whether per-station K slowed the calibration rebuilds.

## To do

1. **Tests** for `station_k`: a station with a real Sunday difference gets a small weekend K and keeps
   its Sunday shape; a noise-only station stays pooled; `w = 1` equals `empirical_k` on that station
   alone; `w = 0` uses the system τ² with the station's own σ²; holidays use `profiles.k`; fixed-K
   recipes ignore it; meta carries `station_k_weight` and per-station `k`. Run the full suite.
2. **Backtest** (`backtest.py` `methods_for`): add `GLOBAL_K` (calibrated) next to production. Tune `w`
   over e.g. {0.25, 0.5, 0.75, 1.0}. Cheapest: monkeypatch `backtest.methods_for` in a scratch script
   with uncalibrated variants, then run the calibrated pair once. Use two windows (last 21 days, and
   `--end-offset 21`). Differences under ~1 % are noise.
3. **Detection lag** (the user's question: "if a station becomes day-to-day different later, how long
   until we notice?"). Simulate: take a station with no weekend difference, set its Sunday 18–24 h bikes
   to 0 from date D on, rebuild nightly for D+1…D+56, count nights until the published Sunday shows
   50 % / 80 % of the change. Compare a few `w` values and `GLOBAL_K`. My unmeasured guess for A:
   3–5 weeks for a strong change, fully after 8 weeks; small changes may never show (acceptable).
4. Write `docs/superpowers/specs/2026-12-09-per-station-k-design.md` (the code comment on
   `STATION_K_WEIGHT` already points there) with the results of 2 and 3; update README's build
   description and the 2026-12-08 accuracy spec's meta section.
5. Check the frontend tolerates the new station `k` field (`frontend/src/data/api.test.ts`).
6. Commit, then offer a PR.

Also proposed but not started: a weekday/weekend split of the trip planner's live-forecast table and
fade rate (`fit_nowcast`, `frontend/src/trip/nowcast.ts`). First check, from the logs, whether live
deviations fade more slowly on weekends; drop the idea if not.

## Findings so far (1 Oct – 7 Dec 2026, holidays and special days left out)

Scripts in this folder reproduce these.

- **Sat vs Sun, real and stable** (split-half Oct vs Nov r ≈ 0.95): Masarykova DDC (Sunday evening
  empties), Kopališče Kolezija (Sunday fuller: 5–11 vs 1–2 bikes).
- **Shopping stations** (BTC Dvorana A, IKEA, Citypark, Supernova Rudnik): Sunday bike *level* isn't
  different, the count is frozen. Movement per day (Σ|Δbikes| 06–23 h) Sat 22–69 vs Sun 2–32. Per-station
  K won't fix these (it's about level); the live-forecast idea above would.
- **Mon–Fri**: 6/88 stations pass a permutation test after BH correction (16 at p < 0.05 vs ~4 by
  chance), but only partly repeat between Oct and Nov (r 0.24–0.52): Masarykova (Friday full from the
  morning), Gerbičeva (low Wednesday midday), Dunajska–PS Mercator (Monday morning half of Tuesday),
  Ilirska (fuller Friday evenings), Rožna dolina, Trg MDB.
- System-wide, Sat-vs-Sun empirical K hits the 1000 cap for bikes/docks: across all stations weekend
  pooling is right; only a handful of stations differ.

## Scripts

Need numpy and holidays: `uv run --no-project --with numpy --with holidays python -I <script> …`.
`WORK` is any scratch directory **outside /tmp** (the /tmp quota ran out during this session).

- `satsun.py <raw_dir> <WORK>/daily.pkl`: loads the logs through the production accumulator, writes
  the pickle the others read, prints Citypark Sat/Sun days and K comparisons. Run first.
- `daytype_var.py <WORK>`: per-station permutation tests (curve and movement), BH-corrected.
- `split.py <WORK>`: Oct-vs-Nov stability of the flagged stations.
- `move.py <WORK>`: per-day movement at the shopping stations.
- `cmp.py <WORK>`: rebuilt profile vs published `sat.json` (they matched exactly on 2026-12-08).
- `tune_station_k.py <raw_dir> [--end-offset N]` (run from `backend/` with its venv): backtest of the
  per-station K weight vs one K.
- `detection_lag.py <raw_dir>` (same): how many weeks until a new Sunday difference shows.

`daytype_var.py`, `split.py` and `cmp.py` also read `<WORK>/pub/meta.json` (+ `sat.json`): the published
files, gzip-encoded, from `https://bicikeljpublcarkdmfjp24i.blob.core.windows.net/typical/v1/`.

Raw logs (read-only; `az login` has access):

```bash
for m in 2026/09 2026/10 2026/11 2026/12; do
  az storage blob download-batch --account-name bicikeljlcarkdmfjp24i -s bicikelj \
    --pattern "status/$m/*" --auth-mode key -d ~/.cache/bicikelj-raw -o none
done
```

About 300 MB for Oct–Dec. The backtest needs September too (history before the first test day).
