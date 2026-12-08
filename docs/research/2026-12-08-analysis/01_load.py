"""Load all raw status/YYYY/MM/DD.jsonl files into one parquet (read-only on raw dir).

Usage: .venv/bin/python -I 01_load.py <raw_dir> <out_parquet>
"""
import json
import sys
from pathlib import Path

import pandas as pd

raw, out = Path(sys.argv[1]), Path(sys.argv[2])
cols = ["ts", "station_id", "bikes", "docks", "bikes_disabled", "docks_disabled",
        "is_installed", "is_renting", "is_returning", "last_reported"]
frames, bad = [], 0
for f in sorted((raw / "status").glob("*/*/*.jsonl")):
    rows = []
    with f.open("rb") as fh:
        for line in fh:
            if not line.strip():
                continue
            try:
                r = json.loads(line)
                rows.append([r.get(c) for c in cols])
            except ValueError:
                bad += 1
    df = pd.DataFrame(rows, columns=cols)
    df["file"] = f"{f.parent.parent.name}-{f.parent.name}-{f.stem}"
    df["line_no"] = range(len(df))
    frames.append(df)
df = pd.concat(frames, ignore_index=True)
df["station_id"] = df["station_id"].astype(str)
for c in ["bikes", "docks", "bikes_disabled", "docks_disabled"]:
    df[c] = pd.to_numeric(df[c]).astype("int32")
df["last_reported"] = pd.to_numeric(df["last_reported"]).astype("Int64")
df["ts"] = df["ts"].astype("int64")
df.to_parquet(out)
print(f"rows={len(df)} files={len(frames)} bad_lines={bad}")
