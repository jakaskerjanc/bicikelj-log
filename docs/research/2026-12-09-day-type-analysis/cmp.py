from pathlib import Path
import sys, pickle, json, gzip
from datetime import date
sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend" / "src"))
from bicikelj_log.typical import build_calibrated
from bicikelj_log.daytypes import DayType
SP = sys.argv[1]
daily = pickle.load(open(f"{SP}/daily.pkl", "rb"))
p = build_calibrated(daily, date(2026, 12, 8))
print({str(k): round(v.days_used, 1) for k, v in p.items()})
pub = json.loads(gzip.decompress(open(f"{SP}/pub/sat.json", "rb").read()))["stations"]
for sid in ["34", "35", "1", "63"]:
    print(sid, "mine", [round(x, 1) for x in p[DayType.SAT].stations[sid]["bikes"][40:80:8]],
          "pub", pub[sid]["bikes"][40:80:8])
