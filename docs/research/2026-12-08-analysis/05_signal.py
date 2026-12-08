"""Is the weekday-to-weekday difference signal or noise? (task B evidence)

Usage: BICIKELJ_SRC=backend/src .venv/bin/python -I 05_signal.py <daily.npz>
"""
import os
import sys
from datetime import date

sys.path.insert(0, os.environ["BICIKELJ_SRC"])
import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402

from bicikelj_log.daytypes import DAY_TYPES, day_type  # noqa: E402

np.seterr(invalid="ignore", divide="ignore")
z = np.load(sys.argv[1])
V = z["V"]
stations = list(z["stations"])
days = [date.fromisoformat(d) for d in z["days"]]
DT = np.array([DAY_TYPES.index(day_type(d)) for d in days])
F, S, D, T = V.shape
full = np.arange(1, D - 1)  # drop partial first/last local day
B = V[0]

wd = [d for d in full if DT[d] < 5]
iso_week = np.array([days[d].isocalendar()[1] for d in range(D)])


def dev_by_type(sel):
    """deviation of each weekday-type mean from the Mon-Fri mean, per (station, slot): (5,S,T)"""
    sel = np.array(sel)
    grand = np.nanmean(B[:, sel, :], 1)
    return np.array([np.nanmean(B[:, sel[DT[sel] == t], :], 1) - grand for t in range(5)])


even = [d for d in wd if iso_week[d] % 2 == 0]
odd = [d for d in wd if iso_week[d] % 2 == 1]
a, b = dev_by_type(even), dev_by_type(odd)
ok = ~np.isnan(a) & ~np.isnan(b)
r = np.corrcoef(a[ok], b[ok])[0, 1]
print(f"split-half (odd vs even ISO weeks) correlation of per-station/slot weekday deviations: r={r:.3f}; "
      f"Spearman-Brown reliability of full-data deviation {2 * r / (1 + r):.3f}")
for t in range(5):
    m = ok[t]
    print(f"  {DAY_TYPES[t]}: r={np.corrcoef(a[t][m], b[t][m])[0, 1]:.3f}")
# daytime only
day_slots = np.zeros(T, bool)
day_slots[24:88] = True  # 06:00-22:00
okd = ok & day_slots[None, None, :]
print(f"  06-22h only: r={np.corrcoef(a[okd], b[okd])[0, 1]:.3f}")
# smoothed (hourly) deviations: is there signal at coarser resolution?
ah = np.nanmean(a.reshape(5, S, 24, 4), 3)
bh = np.nanmean(b.reshape(5, S, 24, 4), 3)
okh = ~np.isnan(ah) & ~np.isnan(bh)
print(f"  hourly-averaged deviations: r={np.corrcoef(ah[okh], bh[okh])[0, 1]:.3f}")
ad = np.nanmean(a[:, :, 24:88], 2)
bd = np.nanmean(b[:, :, 24:88], 2)
okd2 = ~np.isnan(ad) & ~np.isnan(bd)
print(f"  whole-day (06-22h) mean deviation per station x weekday: r={np.corrcoef(ad[okd2], bd[okd2])[0, 1]:.3f}")

# variance decomposition per (station, slot): within-type day-to-day vs between-type
sel = np.array(wd)
means, vars_, ns = [], [], []
for t in range(5):
    x = B[:, sel[DT[sel] == t], :]
    means.append(np.nanmean(x, 1))
    vars_.append(np.nanvar(x, 1, ddof=1))
    ns.append((~np.isnan(x)).sum(1))
means, vars_, ns = map(np.array, (means, vars_, ns))
sigma2 = np.nanmean(vars_)
between = np.nanmean(np.nanvar(means, 0, ddof=1))
nbar = np.nanmean(ns)
tau2 = between - sigma2 / nbar
print(f"\nbikes, Mon-Fri over all {len(wd)} weekdays: within-type day-to-day SD {np.sqrt(sigma2):.2f} bikes; "
      f"between-type SD of means {np.sqrt(between):.2f}; expected from noise alone {np.sqrt(sigma2 / nbar):.2f} (n~{nbar:.1f}); "
      f"true between-weekday SD tau={np.sqrt(max(tau2, 0)):.2f}; implied K=sigma2/tau2={sigma2 / tau2:.1f} days")
# same with an 8-sample window (what production sees per day type)
print("implied shrinkage weight on own day type with n=3.5 effective days and that K:", round(3.5 / (3.5 + sigma2 / tau2), 3))

# system-wide day-of-week effects: mean deviation over stations by hour
dev_all = dev_by_type(wd)
hourly = np.nanmean(np.abs(dev_all).reshape(5, S, 24, 4), axis=(1, 3))
sysdev = np.nanmean(dev_all.reshape(5, S, 24, 4), axis=3)  # signed, per station
print("\nmean |weekday deviation| (bikes) over stations, by hour (06..21):")
print(pd.DataFrame(hourly[:, 6:22], index=DAY_TYPES[:5], columns=range(6, 22)).round(2).to_string())

# weekend: sat vs sun difference reliability
we = [d for d in full if DT[d] in (5, 6)]
sat_e = [d for d in we if iso_week[d] % 2 == 0]
sat_o = [d for d in we if iso_week[d] % 2 == 1]


def sat_minus_sun(sel):
    sel = np.array(sel)
    return np.nanmean(B[:, sel[DT[sel] == 5], :], 1) - np.nanmean(B[:, sel[DT[sel] == 6], :], 1)


x, y = sat_minus_sun(sat_e), sat_minus_sun(sat_o)
okw = ~np.isnan(x) & ~np.isnan(y)
print(f"\nSat-Sun difference split-half r={np.corrcoef(x[okw], y[okw])[0, 1]:.3f}")
# weekday vs weekend difference reliability
def wk_minus_we(sel):
    sel = np.array(sel)
    return np.nanmean(B[:, sel[DT[sel] < 5], :], 1) - np.nanmean(B[:, sel[(DT[sel] == 5) | (DT[sel] == 6)], :], 1)


allf = list(full)
e_ = [d for d in allf if iso_week[d] % 2 == 0]
o_ = [d for d in allf if iso_week[d] % 2 == 1]
x, y = wk_minus_we(e_), wk_minus_we(o_)
okw = ~np.isnan(x) & ~np.isnan(y)
print(f"weekday-minus-weekend difference split-half r={np.corrcoef(x[okw], y[okw])[0, 1]:.3f}")

# drift: Sep/Oct first 4 weeks vs last 4 weeks, station-level mean bikes (06-22h), weekdays
first = [d for d in wd if d < wd[0] + 28]
last = [d for d in wd if d > wd[-1] - 28]
m1 = np.nanmean(B[:, first, 24:88], axis=(1, 2))
m2 = np.nanmean(B[:, last, 24:88], axis=(1, 2))
okm = ~np.isnan(m1) & ~np.isnan(m2)
dd = m2[okm] - m1[okm]
print(f"\nstation mean daytime bikes, last 4 weeks minus first 4 weeks: mean {dd.mean():+.2f}, mean |.| {np.abs(dd).mean():.2f}, "
      f"stations shifting >3 bikes: {(np.abs(dd) > 3).sum()} of {okm.sum()}")
pe1 = np.nanmean(V[2][:, first, 24:88]); pe2 = np.nanmean(V[2][:, last, 24:88])
pf1 = np.nanmean(V[3][:, first, 24:88]); pf2 = np.nanmean(V[3][:, last, 24:88])
print(f"system daytime p_empty first 4w {pe1:.3f} -> last 4w {pe2:.3f}; p_full {pf1:.3f} -> {pf2:.3f}")
# weekly series
wk = pd.Series({days[d]: np.nanmean(B[:, d, 24:88]) for d in full})
pe = pd.Series({days[d]: np.nanmean(V[2][:, d, 24:88]) for d in full})
pf = pd.Series({days[d]: np.nanmean(V[3][:, d, 24:88]) for d in full})
dfw = pd.DataFrame({"bikes": wk, "p_empty": pe, "p_full": pf})
dfw.index = pd.to_datetime(dfw.index)
print(dfw.resample("W-SUN").mean().round(3).to_string())
