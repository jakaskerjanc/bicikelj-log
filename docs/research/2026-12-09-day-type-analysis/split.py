from pathlib import Path
import sys, pickle, json, gzip
from datetime import date, timedelta
import numpy as np
sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend" / "src"))
from bicikelj_log.daytypes import day_type, special_day, DayType as D
SP = sys.argv[1]
daily = pickle.load(open(f"{SP}/daily.pkl", "rb"))
names = {s["id"]: s["name"] for s in json.loads(gzip.decompress(open(f"{SP}/pub/meta.json", "rb").read()))["stations"]}
days = [date(2026, 10, 1) + timedelta(i) for i in range(68)]
days = [d for d in days if day_type(d) != D.HOLIDAY and special_day(d) is None]
cut = date(2026, 11, 4)
def curves(sid, types, part):
    out = {}
    for t in types:
        rows = []
        for d in days:
            if str(day_type(d)) != t or (d < cut) != (part == 0): continue
            x = [daily.get((sid, d, s)) for s in range(24, 92)]
            if any(v is None for v in x): continue
            rows.append([v.bikes for v in x])
        out[t] = (np.array(rows).reshape(len(rows), -1, 4).mean(2), len(rows))
    return out
WK = ["mon", "tue", "wed", "thu", "fri"]
def show(sid, types, hours):
    a, b = curves(sid, types, 0), curves(sid, types, 1)
    da = np.stack([a[t][0].mean(0) for t in types]); db = np.stack([b[t][0].mean(0) for t in types])
    da -= da.mean(0); db -= db.mean(0)
    r = np.corrcoef(da.ravel(), db.ravel())[0, 1]
    print(f"\n{sid} {names[sid]}  split-half r={r:+.2f}  (Oct n={[a[t][1] for t in types]}, Nov+ n={[b[t][1] for t in types]})")
    print("      " + " ".join(f"{h:>5}h" for h in hours))
    for t in types:
        for nm, c in (("Oct", a), ("Nov", b)):
            m = c[t][0].mean(0)
            print(f"{t} {nm} " + " ".join(f"{m[h-6]:6.1f}" for h in hours))
for sid in ["10", "78", "13", "17", "26", "29"]:
    show(sid, WK, [7, 9, 12, 15, 18, 21])
for sid in ["10", "64"]:
    show(sid, ["sat", "sun"], [8, 10, 12, 14, 17, 20, 22])
