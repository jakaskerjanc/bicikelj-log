from pathlib import Path
import sys, pickle
from datetime import date, timedelta
sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend" / "src"))
from bicikelj_log.daytypes import day_type, special_day, DayType as D
daily = pickle.load(open(f"{sys.argv[1]}/daily.pkl", "rb"))
days = [date(2026, 10, 1) + timedelta(i) for i in range(68)]
for sid, nm in [("35", "BTC Dvorana A"), ("63", "IKEA"), ("34", "Citypark"), ("83", "Supernova Rudnik")]:
    out = {}
    for d in days:
        if day_type(d) not in (D.SAT, D.SUN): continue
        x = [daily.get((sid, d, s)) for s in range(24, 92)]
        if any(v is None for v in x): continue
        out.setdefault(str(day_type(d)), []).append(round(sum(abs(a.bikes - b.bikes) for a, b in zip(x, x[1:]))))
    print(f"{nm:18} sat {out['sat']}\n{'':18} sun {out['sun']}")
