"""Data audit (task A). Usage: .venv/bin/python -I 02_audit.py <all.parquet> <raw_dir>"""
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd

pd.set_option("display.width", 200)
pd.set_option("display.max_columns", 30)
df = pd.read_parquet(sys.argv[1])
raw = Path(sys.argv[2])
TZ = "Europe/Ljubljana"


def h(t):
    print(f"\n=== {t} ===")


h("rows / duplicates")
print("rows", len(df), "stations", df.station_id.nunique(), "files", df.file.nunique())
dup = df.duplicated(["station_id", "ts"], keep=False)
print("rows in dup (station,ts) groups", int(dup.sum()))
vals = ["bikes", "docks", "is_installed", "is_renting"]
if dup.any():
    g = df[dup].groupby(["station_id", "ts"])[vals].nunique()
    print("dup groups", len(g), "with differing values", int((g.max(axis=1) > 1).sum()))
# duplicates across files?
fx = df.groupby(["station_id", "ts"]).file.nunique()
print("(station,ts) present in >1 file:", int((fx > 1).sum()))
# out of order inside files: ts per line order
polls = df.drop_duplicates(["file", "ts"])[["file", "ts", "line_no"]].sort_values(["file", "line_no"])
ooo = polls.groupby("file").ts.apply(lambda s: int((s.diff() < 0).sum()))
print("out-of-order poll blocks within files:", int(ooo.sum()), "files affected", int((ooo > 0).sum()))
# ts in a file not matching its UTC day
fday = pd.to_datetime(polls.file, format="%Y-%m-%d").dt.date
tday = pd.to_datetime(polls.ts, unit="s", utc=True).dt.date
print("polls whose ts falls outside their file's UTC day:", int((fday.values != tday.values).sum()))

h("poll cadence (unique feed timestamps)")
ts = np.sort(df.ts.unique())
d = np.diff(ts)
print("unique ts", len(ts), "first", pd.to_datetime(ts[0], unit="s", utc=True), "last", pd.to_datetime(ts[-1], unit="s", utc=True))
print("diff seconds quantiles", {q: float(np.quantile(d, q)) for q in (0, .01, .05, .25, .5, .75, .95, .99, 1)})
for thr in (360, 600, 900, 1800, 3600):
    print(f"gaps > {thr}s: {int((d > thr).sum())}, total missing-ish hours {float(d[d > thr].sum() / 3600):.1f}")
big = np.argsort(d)[-12:][::-1]
print("largest gaps:")
for i in big:
    print("  ", pd.to_datetime(ts[i], unit="s", utc=True).tz_convert(TZ), "->", pd.to_datetime(ts[i + 1], unit="s", utc=True).tz_convert(TZ), f"{d[i] / 60:.0f} min")
# distance from a 5-minute grid (poll fires */5 but ts = feed last_updated)
off = ts % 300
print("ts mod 300 quantiles (s):", np.quantile(off, [0, .25, .5, .75, 1]).tolist())
# rows per poll
rpp = df.groupby("ts").station_id.nunique()
print("stations per poll:", rpp.value_counts().sort_index().to_dict())

h("polls per local day and per slot")
lt = pd.to_datetime(pd.Series(ts), unit="s", utc=True).dt.tz_convert(TZ)
ld = lt.dt.date
slot = lt.dt.hour * 4 + lt.dt.minute // 15
per_day = ld.value_counts().sort_index()
print("polls per local day: min", per_day.min(), "median", per_day.median(), "max", per_day.max())
print("days with < 280 polls:", per_day[per_day < 280].to_dict())
ps = pd.DataFrame({"d": ld, "s": slot}).value_counts()
full_days = per_day.index[1:-1]
ps2 = ps[ps.index.get_level_values(0).isin(full_days)]
print("polls per (day,slot) distribution:", ps2.value_counts().sort_index().to_dict())
exp = len(full_days) * 96
print(f"(day,slot) cells with 0 polls among full local days: {exp - len(ps2)} of {exp}")
h("DST 2026-10-25")
import datetime as dtm
dd = dtm.date(2026, 10, 25)
print("polls that day", per_day.get(dd), "slots 8..11:", {s: int(ps.get((dd, s), 0)) for s in range(6, 14)})

h("stations over time, capacity")
first = df.groupby("station_id").ts.min()
last = df.groupby("station_id").ts.max()
print("stations first seen after first poll:", {k: str(pd.to_datetime(v, unit='s', utc=True).date()) for k, v in first[first > ts[0] + 3600].items()})
print("stations last seen before last poll:", {k: str(pd.to_datetime(v, unit='s', utc=True).date()) for k, v in last[last < ts[-1] - 3600].items()})
caps = {}
for f in sorted((raw / "station_information").glob("*.json")):
    info = json.loads(f.read_text())
    for s in info["data"]["stations"]:
        caps.setdefault(str(s["station_id"]), {})[f.stem] = s.get("capacity")
print("station_information snapshots:", len(list((raw / 'station_information').glob('*.json'))))
chg = {k: v for k, v in caps.items() if len(set(v.values())) > 1}
print("stations with capacity change across snapshots:", len(chg))
for k, v in list(chg.items())[:10]:
    seq = []
    for day, c in sorted(v.items()):
        if not seq or seq[-1][1] != c:
            seq.append((day, c))
    print("  ", k, seq)
latest_cap = {k: v[max(v)] for k, v in caps.items()}
print("stations in snapshots:", len(caps), "in status:", df.station_id.nunique(),
      "status-only:", sorted(set(df.station_id) - set(caps)), "info-only:", sorted(set(caps) - set(df.station_id)))

h("installed / renting")
df["usable"] = df.is_installed.astype(bool) & df.is_renting.astype(bool)
print("unusable row share", round(1 - df.usable.mean(), 4))
print("flag combos:", df.groupby(["is_installed", "is_renting", "is_returning"]).size().to_dict())
u = df.groupby("station_id").usable.mean().sort_values()
print("stations with usable share < 0.99:", u[u < 0.99].round(3).to_dict())
# longest unusable spells
dfs = df.sort_values(["station_id", "ts"])
spells = []
for sid, g in dfs.groupby("station_id"):
    x = (~g.usable).astype(int).values
    t = g.ts.values
    start = None
    for i, v in enumerate(x):
        if v and start is None:
            start = i
        if (not v or i == len(x) - 1) and start is not None:
            end = i if v else i - 1
            spells.append((sid, t[start], t[end], (t[end] - t[start]) / 3600))
            start = None
sp = pd.DataFrame(spells, columns=["sid", "start", "end", "hours"]).sort_values("hours", ascending=False)
sp["start"] = pd.to_datetime(sp.start, unit="s", utc=True).dt.tz_convert(TZ)
print("unusable spells:", len(sp), "longer than 1h:", int((sp.hours > 1).sum()), "longer than 24h:", int((sp.hours > 24).sum()))
print(sp.head(10).to_string())

h("capacity consistency")
df["cap"] = df.station_id.map(latest_cap)
df["slack"] = df.cap - df.bikes - df.docks - df.bikes_disabled - df.docks_disabled
uu = df[df.usable]
print("slack = cap - bikes - docks - disabled, usable rows:", uu.slack.value_counts().sort_index().head(25).to_dict())
print("share slack==0:", round((uu.slack == 0).mean(), 4), " share bikes+docks==cap:", round(((uu.bikes + uu.docks) == uu.cap).mean(), 4))
sl = uu.groupby("station_id").slack.agg(["mean", "min", "max"])
print("stations with mean |slack| > 0.5:", sl[sl["mean"].abs() > 0.5].round(2).to_dict("index"))
print("bikes_disabled>0 row share", round((uu.bikes_disabled > 0).mean(), 4), "mean", round(uu.bikes_disabled.mean(), 3),
      "docks_disabled>0 share", round((uu.docks_disabled > 0).mean(), 4), "mean", round(uu.docks_disabled.mean(), 3))
print("bikes > cap rows:", int((uu.bikes > uu.cap).sum()), "docks > cap rows:", int((uu.docks > uu.cap).sum()))

h("stuck stations / staleness")
# per station: longest run with identical (bikes,docks) among usable polls, daytime incl.
runs = []
for sid, g in dfs[dfs.usable].groupby("station_id"):
    key = g.bikes.values * 1000 + g.docks.values
    t = g.ts.values
    brk = np.r_[0, np.nonzero(np.diff(key))[0] + 1, len(key)]
    lens = [(t[brk[i + 1] - 1] - t[brk[i]]) / 3600 for i in range(len(brk) - 1)]
    j = int(np.argmax(lens))
    runs.append((sid, max(lens), pd.to_datetime(t[brk[j]], unit="s", utc=True).tz_convert(TZ), int(key[brk[j]] // 1000), int(key[brk[j]] % 1000),
                 sum(x for x in lens if x >= 24)))
rr = pd.DataFrame(runs, columns=["sid", "max_const_h", "from", "bikes", "docks", "h_in_runs_ge24h"]).sort_values("max_const_h", ascending=False)
print("stations whose longest constant run >= 24h:", int((rr.max_const_h >= 24).sum()), ">= 72h:", int((rr.max_const_h >= 72).sum()))
print(rr.head(15).to_string())
lr = df.last_reported.astype("float")
age = (df.ts - lr) / 3600
print("ts - last_reported (h) quantiles:", age.quantile([.05, .25, .5, .75, .95, .99]).round(2).to_dict())
print("negative ages:", int((age < 0).sum()))
# does last_reported change when bikes/docks change?
g2 = dfs[["station_id", "ts", "bikes", "docks", "last_reported"]].copy()
same_sid = g2.station_id.eq(g2.station_id.shift())
chg_bd = same_sid & ((g2.bikes != g2.bikes.shift()) | (g2.docks != g2.docks.shift()))
chg_lr = same_sid & (g2.last_reported != g2.last_reported.shift())
print("consecutive-poll changes: bikes/docks changed", int(chg_bd.sum()), "of which last_reported also changed", int((chg_bd & chg_lr).sum()),
      "; last_reported changed without bikes/docks change", int((chg_lr & ~chg_bd).sum()))

h("system level over time (seasonality / regime)")
uu = df[df.usable].copy()
lt2 = pd.to_datetime(uu.ts, unit="s", utc=True).dt.tz_convert(TZ)
uu["ld"] = lt2.dt.date
uu["hr"] = lt2.dt.hour
sysp = uu.groupby("ts").agg(bikes=("bikes", "sum"), docks=("docks", "sum"), n=("station_id", "size"), empty=("bikes", lambda s: (s == 0).sum()), full=("docks", lambda s: (s == 0).sum()))
sysp["ld"] = pd.to_datetime(sysp.index, unit="s", utc=True).tz_convert(TZ).date
sysp["wk"] = pd.to_datetime(sysp.index, unit="s", utc=True).tz_convert(TZ).to_period("W").astype(str)
wk = sysp.groupby("wk").agg(bikes_docked_mean=("bikes", "mean"), bikes_docked_max=("bikes", "max"), empty_st=("empty", "mean"), full_st=("full", "mean"))
# activity: sum |Δbikes| per station between consecutive polls (proxy for check-outs+returns, incl. rebalancing)
dd2 = dfs[dfs.usable][["station_id", "ts", "bikes"]].copy()
dd2["db"] = dd2.groupby("station_id").bikes.diff()
dd2["dt"] = dd2.groupby("station_id").ts.diff()
dd2 = dd2[dd2.dt <= 600]
dd2["wk"] = pd.to_datetime(dd2.ts, unit="s", utc=True).dt.tz_convert(TZ).dt.to_period("W").astype(str)
dd2["ld"] = pd.to_datetime(dd2.ts, unit="s", utc=True).dt.tz_convert(TZ).dt.date
act = dd2.groupby("wk").db.apply(lambda s: s.abs().sum())
ndays = dd2.groupby("wk").ld.nunique()
wk["abs_dbikes_per_day"] = (act / ndays).round(0)
wk["big_jumps_ge5_per_day"] = (dd2[dd2.db.abs() >= 5].groupby("wk").size() / ndays).round(1)
print(wk.round(1).to_string())
print("max total docked bikes per local day (approx fleet in docks) first/last 5 days:")
md = sysp.groupby("ld").bikes.max()
print(md.head(5).to_dict(), md.tail(5).to_dict())
print("hourly activity profile (mean |dbikes| per poll-pair summed over stations), weekday:")
dd2["hr"] = pd.to_datetime(dd2.ts, unit="s", utc=True).dt.tz_convert(TZ).dt.hour
dd2["wd"] = pd.to_datetime(dd2.ts, unit="s", utc=True).dt.tz_convert(TZ).dt.weekday
hrp = dd2[dd2.wd < 5].groupby("hr").db.apply(lambda s: s.abs().sum()) / dd2[dd2.wd < 5].ld.nunique()
print(hrp.round(0).to_dict())
jumps = dd2[dd2.db.abs() >= 5]
print("jumps |Δbikes|>=5 within <=10 min:", len(jumps), "per day", round(len(jumps) / dd2.ld.nunique(), 1), "by hour:", jumps.hr.value_counts().sort_index().to_dict())
print("jump size distribution:", jumps.db.abs().value_counts().sort_index().head(15).to_dict())
sysp.to_parquet(Path(sys.argv[1]).with_name("system_per_poll.parquet"))
rr.to_csv(Path(sys.argv[1]).with_name("stuck_runs.csv"), index=False)
sp.to_csv(Path(sys.argv[1]).with_name("unusable_spells.csv"), index=False)
