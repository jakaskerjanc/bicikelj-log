"""How long until a new day-type difference shows in the published profile?

Takes stations whose Saturday and Sunday look alike, empties their Sunday evenings (18-24 h, bikes = 0)
from CHANGE on, and for every Sunday after it builds the profile the nightly job would have published
that morning, with and without the change. Reported: the share of the change the published Sunday
evening shows, per recipe (one K for all, and per-station K with several weights).

Bikes are never calibrated, so uncalibrated builds are exact for them.
Usage (from backend/): .venv/bin/python -I ../docs/research/2026-12-09-day-type-analysis/detection_lag.py <raw_dir>
"""
import statistics
import sys
from concurrent.futures import ProcessPoolExecutor
from dataclasses import replace
from datetime import date, timedelta
from multiprocessing import get_context
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend" / "src"))
from bicikelj_log import backtest as bt  # noqa: E402
from bicikelj_log.daytypes import DayType, day_type  # noqa: E402
from bicikelj_log.typical import GLOBAL_K, PRODUCTION, SlotValues, build_profiles  # noqa: E402

CHANGE = date(2026, 10, 18)  # a Sunday; data starts 2026-09-11, so the window before it is 37 days
EVENING = range(18 * 4, 24 * 4)
N_STATIONS = 5
RECIPES = {"one K": replace(GLOBAL_K, calibrate=False)} | {
    f"w={w}": replace(PRODUCTION, calibrate=False, station_k_weight=w) for w in (0.25, 0.5, 0.75, 1.0)}

_DAILY: dict = {}
_CHANGED: dict = {}


def evening(daily, sid, day):
    vals = [v.bikes for s in EVENING if (v := daily.get((sid, day, s))) is not None]
    return sum(vals) / len(vals) if vals else None


def pick_stations(daily) -> list[str]:
    """Stations with a busy Sunday evening (≥ 6 bikes) and the smallest Sat-vs-Sun evening gap before CHANGE."""
    days = [CHANGE - timedelta(days=i) for i in range(1, 38)]
    scores = []
    for sid in sorted({k[0] for k in daily}):
        by = {DayType.SAT: [], DayType.SUN: []}
        for d in days:
            if day_type(d) in by and (e := evening(daily, sid, d)) is not None:
                by[day_type(d)].append(e)
        if len(by[DayType.SAT]) >= 4 and len(by[DayType.SUN]) >= 4:
            sat, sun = (sum(v) / len(v) for v in by.values())
            if sun >= 6:
                scores.append((abs(sat - sun), sid))
    return [sid for _, sid in sorted(scores)[:N_STATIONS]]


def build(args):
    which, recipe_name, build_date, stations = args
    daily = _CHANGED if which == "changed" else _DAILY
    p = build_profiles(daily, build_date, RECIPES[recipe_name])
    sun = p[DayType.SUN].stations
    vals = {sid: sum(sun[sid]["bikes"][s] for s in EVENING) / len(EVENING) for sid in stations}
    ks = {sid: p.station_k.get(sid, {}).get("weekend", p.k)["bikes"] for sid in stations}
    return which, recipe_name, build_date, vals, ks


def main() -> None:
    global _DAILY, _CHANGED
    data = bt.load(Path(sys.argv[1]))
    _DAILY = data.daily
    stations = pick_stations(_DAILY)
    _CHANGED = dict(_DAILY)
    for (sid, day, slot), v in _DAILY.items():
        if sid in stations and day >= CHANGE and day_type(day) == DayType.SUN and slot in EVENING:
            _CHANGED[(sid, day, slot)] = SlotValues(0.0, v.docks, 1.0, v.p_full)
    last = data.days[-1]
    sundays = [CHANGE + timedelta(days=7 * i) for i in range(1, 9) if CHANGE + timedelta(days=7 * i) <= last]
    jobs = [(w, r, d, stations) for w in ("orig", "changed") for r in RECIPES for d in sundays]
    with ProcessPoolExecutor(8, mp_context=get_context("fork")) as pool:
        res = list(pool.map(build, jobs))
    got = {(w, r, d): (v, k) for w, r, d, v, k in res}
    print(f"Stations: {stations}; Sunday evenings set to 0 bikes from {CHANGE}")
    print("Share of the change the published Sunday 18-24 h shows (mean over stations), and median weekend K")
    print(f"{'Sunday':10} {'changes seen':>12} " + " ".join(f"{r:>14}" for r in RECIPES))
    for i, d in enumerate(sundays, 1):
        cells = []
        for r in RECIPES:
            orig, _ = got[("orig", r, d)]
            new, k = got[("changed", r, d)]
            shares = [(orig[s] - new[s]) / orig[s] for s in stations if orig[s] > 0.5]
            cells.append(f"{100 * sum(shares) / len(shares):5.0f}% K{statistics.median(k.values()):6.1f}")
        print(f"{d}  {i:>12} " + " ".join(f"{c:>14}" for c in cells))


if __name__ == "__main__":
    main()
