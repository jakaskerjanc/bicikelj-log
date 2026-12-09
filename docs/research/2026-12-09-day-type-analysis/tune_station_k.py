"""Backtest of the per-station K weight w (share of a station's own τ²), against one K for every station.

Uncalibrated builds (bikes are never calibrated; the Brier deltas are indicative only), so it is fast.
Usage (from backend/): .venv/bin/python -I ../docs/research/2026-12-09-day-type-analysis/tune_station_k.py \
    <raw_dir> [--end-offset N] [--weights 0.25,0.5,0.75,1]
"""
import argparse
import sys
from dataclasses import replace
from datetime import timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend" / "src"))
from bicikelj_log import backtest as bt  # noqa: E402
from bicikelj_log.typical import GLOBAL_K, PRODUCTION, build_profiles  # noqa: E402

WEIGHTS: list[float] = []


def methods_for(data, day):
    first = day - timedelta(days=PRODUCTION.window_days + 1)
    daily = bt._restrict(data.daily, first, day - timedelta(days=1))
    one = replace(GLOBAL_K, calibrate=False)
    out = {"production": bt._from_profile(bt._profile_for(build_profiles(daily, day, one), day, one))}
    for w in WEIGHTS:
        r = replace(PRODUCTION, calibrate=False, station_k_weight=w)
        out[f"w={w}"] = bt._from_profile(bt._profile_for(build_profiles(daily, day, r), day, r))
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("data", type=Path)
    ap.add_argument("--end-offset", type=int, default=0)
    ap.add_argument("--test-days", type=int, default=21)
    ap.add_argument("--weights", default="0.25,0.5,0.75,1")
    args = ap.parse_args()
    WEIGHTS.extend(float(x) for x in args.weights.split(","))
    bt.methods_for = methods_for  # inherited by the forked workers
    bt.BASE = "production"
    data = bt.load(args.data)
    days = bt.test_days(data, args.test_days, args.end_offset)
    rows, _ = bt.run(data, days, jobs=8)
    print(f"Test days {days[0]} .. {days[-1]}; base = one K for every station (uncalibrated)")
    for label, keep in (("all days", lambda r: True), ("Mon-Fri", lambda r: r["day_type"] not in ("sat", "sun")),
                        ("Sat-Sun", lambda r: r["day_type"] in ("sat", "sun"))):
        sel = [r for r in rows if keep(r)]
        print(f"\n== {label} ==")
        for s in bt.summarise(sel):
            print(f"{s['method']:12} days {s['days']:2}  bikes MAE {s['bikes_MAE']:.3f} "
                  f"{s['d_bikes_MAE_%']:+5.2f}% ±{s['d_bikes_MAE_SE_%']:.2f} (better {s['days_better_bikes_MAE']:2})  "
                  f"empty Brier {s['d_empty_Brier_%']:+5.2f}% ±{s['d_empty_Brier_SE_%']:.2f}  "
                  f"full Brier {s['d_full_Brier_%']:+5.2f}%")


if __name__ == "__main__":
    main()
