import sys, statistics as st
from datetime import date
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend" / "src"))
from bicikelj_log.backtest import load
from bicikelj_log.typical import build_profiles, window_days, empirical_k, PRODUCTION, Recipe, SLOTS_PER_DAY
from bicikelj_log.daytypes import day_type, special_day, DayType
import pickle
data = load(Path(sys.argv[1]))
pickle.dump(data.daily, open(sys.argv[2], "wb"))
daily = data.daily
today = date(2026, 12, 8)
win = [d for d in window_days(today) if special_day(d) is None]
SID = "34"
hrs = range(6, 23, 2)
print("Citypark raw mean bikes per day at hour (window days):")
for d in win:
    dt = day_type(d)
    if dt in (DayType.SAT, DayType.SUN, DayType.HOLIDAY):
        row = [daily.get((SID, d, h*4)) for h in hrs]
        print(d, dt, " ".join(f"{r.bikes:5.1f}" if r else "   - " for r in row))
# K estimated from weekend (sat vs sun) samples, analogous to the weekday estimate
wk = {}
for (sid, d, slot), v in daily.items():
    if d in win and day_type(d) in (DayType.SAT, DayType.SUN):
        wk.setdefault((sid, slot, day_type(d)), []).append(v)
print("K from Sat vs Sun:", empirical_k(wk))
prod = build_profiles(daily, today)
print("production k:", prod.k)
for k in (2.0, 8.0):
    alt = build_profiles(daily, today, Recipe(k=k))
    for name, p in (("prod", prod), (f"k={k}", alt)):
        s, u = p[DayType.SAT].stations[SID], p[DayType.SUN].stations[SID]
        print(f"{name:6} sat", " ".join(f"{s['bikes'][h*4]:5.1f}" for h in hrs))
        print(f"{name:6} sun", " ".join(f"{u['bikes'][h*4]:5.1f}" for h in hrs))
