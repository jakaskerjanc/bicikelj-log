"""Leave-future-out backtest of the typical-availability recipe (review §4).

For each test day D, every method predicts D from data before D only, exactly as the 01:30 job would
have published it that morning, and is scored against D's actual per-slot values.

Run on raw status files downloaded read-only from the raw container (see README, "Backtest"):

    python -m bicikelj_log.backtest --data <dir with status/YYYY/MM/DD.jsonl> [--test-days 21]
        [--end-offset 0] [--until YYYY-MM-DD] [--csv per_day.csv] [--jobs N]

Methods:
  legacy       the recipe published until 2026-12 (K = 2, half-life 21 d, dead-sensor polls kept)
  production   build_calibrated() with PRODUCTION: what the nightly job publishes now
  production, uncalibrated   the same before the probability calibration
  production, one K          production with one K for every station (GLOBAL_K, published 2026-12-08)
  baselines    station-slot mean of all days (no decay), same weekday last week, weekday/weekend pooled

Truth is the day's slot means with dead-sensor polls dropped, so every method is scored on real
observations. Cells are scored only where the truth and every method have a value.
"""
import argparse
import csv
import math
import os
import sys
from collections.abc import Callable, Iterable
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass, replace
from datetime import date, timedelta
from pathlib import Path

from .daytypes import DayType, day_type, published_day, special_day
from .typical import (
    CAL_DAYS, GLOBAL_K, LEGACY, PRODUCTION, SLOTS_PER_DAY, DailySlots, Profile, Recipe, SlotAccumulator,
    SlotKey, build_calibrated, build_profiles, window_days,
)

METRICS = ("bikes_MAE", "bikes_RMSE", "docks_MAE", "empty_Brier", "full_Brier")
BASE = "legacy"
# K so large that each day type is its pooled weekday/weekend group (review §4.2 baseline "K = ∞").
POOLED = Recipe(half_life_days=21, k=1e12, smooth_probabilities=False, calibrate=False, special_days=False)
# Colour bands of the map (frontend/src/data/colors.ts THRESHOLDS) for the calibration check.
BANDS = ((0.0, 0.1), (0.1, 0.3), (0.3, 0.6), (0.6, 1.01))

Prediction = Callable[[str, int], tuple[float | None, ...] | None]  # (station, slot) -> 4 fields


@dataclass
class Data:
    daily: DailySlots  # dead-sensor polls dropped (production, truth)
    legacy: DailySlots  # dead-sensor polls kept (the old recipe's input)
    days: list[date]  # local days with any data, ascending


def load(data_dir: Path) -> Data:
    """Every status/YYYY/MM/DD.jsonl file under data_dir, through the production accumulator."""
    new, old = SlotAccumulator(), SlotAccumulator(drop_dead=False)
    files = sorted((data_dir / "status").glob("*/*/*.jsonl"))
    if not files:
        raise SystemExit(f"no status/YYYY/MM/DD.jsonl files under {data_dir}")
    for f in files:
        lines = f.read_bytes().splitlines()
        new.add_lines(lines)
        old.add_lines(lines)
    daily = new.daily_values()
    return Data(daily, old.daily_values(), sorted({k.day for k in daily}))


def test_days(data: Data, n: int, end_offset: int = 0, until: date | None = None) -> list[date]:
    """The n days before `until` (default: the last day in the data, assumed partial) minus end_offset,
    without public holidays (too few to score, as in the review)."""
    end = (until or data.days[-1]) - timedelta(days=end_offset)
    days = [end - timedelta(days=i) for i in range(n, 0, -1)]
    return [d for d in days if day_type(d) != DayType.HOLIDAY]


def _restrict(daily: DailySlots, first: date, last: date) -> DailySlots:
    """What the job would have loaded: local days first..last."""
    return {k: v for k, v in daily.items() if first <= k.day <= last}


def _from_profile(profile: Profile) -> Prediction:
    def predict(sid: str, slot: int):
        st = profile.stations.get(sid)
        if st is None:
            return None
        return st["bikes"][slot], st["docks"][slot], st["p_empty"][slot], st["p_full"][slot]
    return predict


def _profile_for(profiles, day: date, recipe: Recipe) -> Profile:
    return profiles[published_day(day) if recipe.special_days else day_type(day)]


def _all_days_mean(daily: DailySlots, day: date) -> Prediction:
    window = set(window_days(day))
    sums: dict[tuple[str, int], list[float]] = {}
    for (sid, d, slot), v in daily.items():
        if d in window:
            s = sums.setdefault((sid, slot), [0.0] * 5)
            for i, x in enumerate(v):
                s[i] += x
            s[4] += 1
    return lambda sid, slot: (None if (s := sums.get((sid, slot))) is None else tuple(x / s[4] for x in s[:4]))


def _same_weekday_last_week(daily: DailySlots, day: date, fallback: Prediction) -> Prediction:
    week_ago = day - timedelta(days=7)
    return lambda sid, slot: (daily.get(SlotKey(sid, week_ago, slot)) or fallback(sid, slot))


def methods_for(data: Data, day: date) -> dict[str, Prediction]:
    """Every method's prediction for `day`, from data before `day` only."""
    first = day - timedelta(days=PRODUCTION.window_days + 1)  # the UTC file before the window, as the job
    daily = _restrict(data.daily, first, day - timedelta(days=1))
    legacy_daily = _restrict(data.legacy, first, day - timedelta(days=1))
    legacy = _from_profile(_profile_for(build_profiles(legacy_daily, day, LEGACY), day, LEGACY))
    production = build_calibrated(daily, day, PRODUCTION)
    uncalibrated = build_profiles(daily, day, replace(PRODUCTION, calibrate=False))
    return {
        BASE: legacy,
        "production": _from_profile(_profile_for(production, day, PRODUCTION)),
        "production, uncalibrated": _from_profile(_profile_for(uncalibrated, day, PRODUCTION)),
        "production, one K": _from_profile(_profile_for(build_calibrated(daily, day, GLOBAL_K), day, GLOBAL_K)),
        "baseline: weekday/weekend pooled (K=inf)": _from_profile(
            _profile_for(build_profiles(legacy_daily, day, POOLED), day, POOLED)),
        "baseline: all-days mean, no decay": _all_days_mean(legacy_daily, day),
        "baseline: same weekday last week": _same_weekday_last_week(data.legacy, day, legacy),
    }


def score_day(data: Data, day: date) -> tuple[list[dict], dict[str, list[tuple[float, float]]]]:
    """Per-method metrics for one day, and (production p_empty, observed) pairs for the band check."""
    preds = methods_for(data, day)
    stations = sorted({k.station_id for k in data.daily if k.day == day})
    errors: dict[str, list[list[float]]] = {m: [[] for _ in range(4)] for m in preds}
    bands: dict[str, list[tuple[float, float]]] = {"p_empty": [], "p_full": []}
    n = 0
    for sid in stations:
        for slot in range(SLOTS_PER_DAY):
            truth = data.daily.get(SlotKey(sid, day, slot))
            if truth is None:
                continue
            got = {m: p(sid, slot) for m, p in preds.items()}
            if any(g is None or any(x is None for x in g) for g in got.values()):
                continue
            n += 1
            for m, g in got.items():
                for i in range(4):
                    errors[m][i].append(g[i] - truth[i])
            bands["p_empty"].append((got["production"][2], truth.p_empty))
            bands["p_full"].append((got["production"][3], truth.p_full))
    rows = []
    for m, (eb, ed, ee, ef) in errors.items():
        if not eb:
            continue
        rows.append({
            "method": m, "day": day.isoformat(), "day_type": str(day_type(day)),
            "special": str(special_day(day) or ""), "cells": n,
            "bikes_MAE": sum(abs(e) for e in eb) / n,
            "bikes_RMSE": math.sqrt(sum(e * e for e in eb) / n),
            "docks_MAE": sum(abs(e) for e in ed) / n,
            "empty_Brier": sum(e * e for e in ee) / n,
            "full_Brier": sum(e * e for e in ef) / n,
        })
    return rows, bands


def summarise(rows: Iterable[dict]) -> list[dict]:
    """Mean of the daily metrics per method; Δ% vs legacy, its standard error and days better (paired by day)."""
    by_method: dict[str, dict[str, dict]] = {}
    for r in rows:
        by_method.setdefault(r["method"], {})[r["day"]] = r
    base = by_method[BASE]
    out = []
    for m, days in by_method.items():
        common = sorted(set(days) & set(base))
        row = {"method": m, "days": len(common)}
        for metric in METRICS:
            row[metric] = sum(days[d][metric] for d in common) / len(common)
        for metric in ("bikes_MAE", "empty_Brier", "full_Brier"):
            diffs = [days[d][metric] - base[d][metric] for d in common]
            base_mean = sum(base[d][metric] for d in common) / len(common)
            mean = sum(diffs) / len(diffs)
            sd = math.sqrt(sum((x - mean) ** 2 for x in diffs) / (len(diffs) - 1)) if len(diffs) > 1 else 0.0
            row[f"d_{metric}_%"] = 100 * mean / base_mean if base_mean else 0.0
            row[f"d_{metric}_SE_%"] = 100 * sd / math.sqrt(len(diffs)) / base_mean if base_mean else 0.0
            row[f"days_better_{metric}"] = sum(x < 0 for x in diffs)
        out.append(row)
    return out


def band_table(pairs: list[tuple[float, float]]) -> list[tuple[str, int, float, float]]:
    """(band, cells, mean predicted, mean observed) per map colour band."""
    out = []
    for lo, hi in BANDS:
        sel = [(p, y) for p, y in pairs if lo <= p < hi]
        if sel:
            out.append((f"[{lo:.1f}, {min(hi, 1.0):.1f})", len(sel),
                        sum(p for p, _ in sel) / len(sel), sum(y for _, y in sel) / len(sel)))
    return out


def format_report(days: list[date], summary: list[dict], bands: dict[str, list[tuple[float, float]]]) -> str:
    lines = [f"Test days: {days[0]} .. {days[-1]} ({len(days)} days, public holidays skipped)", ""]
    head = f"{'method':42} {'bikes MAE':>9} {'Δ%':>6} {'±SE':>5} {'better':>6} {'empty Brier':>11} {'Δ%':>6} " \
           f"{'full Brier':>10} {'Δ%':>6}"
    lines += [head, "-" * len(head)]
    for r in summary:
        lines.append(
            f"{r['method']:42} {r['bikes_MAE']:9.3f} {r['d_bikes_MAE_%']:+6.1f} {r['d_bikes_MAE_SE_%']:5.1f} "
            f"{r['days_better_bikes_MAE']:>3}/{r['days']:<2} {r['empty_Brier']:11.4f} {r['d_empty_Brier_%']:+6.1f} "
            f"{r['full_Brier']:10.4f} {r['d_full_Brier_%']:+6.1f}")
    lines += ["", "Δ% is against legacy, paired by day; ±SE is the standard error of that mean; "
              "better = days the method beat legacy on bikes MAE.", ""]
    for field, pairs in bands.items():
        lines.append(f"production {field} by map colour band (cells, mean published, observed):")
        for band, n, p, y in band_table(pairs):
            lines.append(f"  {band:12} {n:7d}  {p:.3f}  {y:.3f}")
    return "\n".join(lines)


_DATA: Data | None = None  # shared with worker processes (fork) instead of pickling it per task


def _score(day: date):
    assert _DATA is not None
    return score_day(_DATA, day)


def run(data: Data, days: list[date], jobs: int = 1) -> tuple[list[dict], dict[str, list[tuple[float, float]]]]:
    global _DATA
    _DATA = data
    if jobs > 1 and "fork" in __import__("multiprocessing").get_all_start_methods():
        import multiprocessing
        with ProcessPoolExecutor(jobs, mp_context=multiprocessing.get_context("fork")) as pool:
            results = list(pool.map(_score, days))
    else:
        results = [_score(d) for d in days]
    rows = [r for day_rows, _ in results for r in day_rows]
    bands: dict[str, list[tuple[float, float]]] = {"p_empty": [], "p_full": []}
    for _, b in results:
        for f in bands:
            bands[f].extend(b[f])
    return rows, bands


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="python -m bicikelj_log.backtest", description=__doc__.split("\n\n")[0])
    ap.add_argument("--data", type=Path, required=True, help="directory containing status/YYYY/MM/DD.jsonl")
    ap.add_argument("--test-days", type=int, default=21)
    ap.add_argument("--end-offset", type=int, default=0, help="move the test window back by this many days")
    ap.add_argument("--until", type=date.fromisoformat, default=None,
                    help="first day after the test window (default: last day in the data, assumed partial)")
    ap.add_argument("--csv", type=Path, default=None, help="write per-day, per-method metrics here")
    ap.add_argument("--jobs", type=int, default=min(8, os.cpu_count() or 1))
    args = ap.parse_args(argv)

    data = load(args.data)
    days = test_days(data, args.test_days, args.end_offset, args.until)
    history = (days[0] - data.days[0]).days if days else 0
    if not days or history < CAL_DAYS:
        print(f"need at least {CAL_DAYS} days of history before the first test day (have {history})", file=sys.stderr)
        return 2
    rows, bands = run(data, days, args.jobs)
    if args.csv:
        with args.csv.open("w", newline="") as f:
            w = csv.DictWriter(f, fieldnames=list(rows[0]))
            w.writeheader()
            w.writerows(rows)
    print(format_report(days, summarise(rows), bands))
    return 0


if __name__ == "__main__":
    sys.exit(main())
