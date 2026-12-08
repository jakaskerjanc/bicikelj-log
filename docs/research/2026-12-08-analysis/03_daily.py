"""Build per-(station, local day, slot) values with the PRODUCTION SlotAccumulator, file by file
exactly as build_typical.run does, and save them as dense arrays.

Usage (from repo root):
  PYTHONPATH=backend/src .venv/bin/python -I 03_daily.py <raw_dir> <out.npz>
(-I ignores PYTHONPATH, so the script inserts it into sys.path itself.)
"""
import os
import sys
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, os.environ["BICIKELJ_SRC"])
import numpy as np  # noqa: E402

from bicikelj_log.typical import FIELDS, SLOTS_PER_DAY, SlotAccumulator  # noqa: E402

raw, out = Path(sys.argv[1]), Path(sys.argv[2])
acc = SlotAccumulator()
# polls per slot, counted the same way (usable polls after per-file dedupe)
from bicikelj_log.typical import local_slot  # noqa: E402
import json  # noqa: E402

npolls: dict = {}
for f in sorted((raw / "status").glob("*/*/*.jsonl")):
    lines = f.read_bytes().splitlines()
    acc.add_lines(lines)
    seen = set()
    for line in lines:
        if not line.strip():
            continue
        r = json.loads(line)
        k = (str(r["station_id"]), int(r["ts"]))
        if k in seen:
            continue
        seen.add(k)
        if r["is_installed"] and r["is_renting"]:
            d, s = local_slot(k[1])
            npolls[(k[0], d, s)] = npolls.get((k[0], d, s), 0) + 1
daily = acc.daily_values()
print("rows_read", acc.rows_read, "bad_lines", acc.bad_lines, "slot cells", len(daily))

stations = sorted({k.station_id for k in daily}, key=lambda s: (len(s), s))
d0 = min(k.day for k in daily)
d1 = max(k.day for k in daily)
days = [d0 + timedelta(days=i) for i in range((d1 - d0).days + 1)]
si = {s: i for i, s in enumerate(stations)}
di = {d: i for i, d in enumerate(days)}
V = np.full((len(FIELDS), len(stations), len(days), SLOTS_PER_DAY), np.nan)
N = np.zeros((len(stations), len(days), SLOTS_PER_DAY), dtype=np.int16)
for k, v in daily.items():
    V[:, si[k.station_id], di[k.day], k.slot] = v
for (sid, d, s), n in npolls.items():
    N[si[sid], di[d], s] = n
np.savez_compressed(out, V=V, N=N, stations=np.array(stations), days=np.array([d.isoformat() for d in days]))
print("stations", len(stations), "days", days[0], "..", days[-1])
