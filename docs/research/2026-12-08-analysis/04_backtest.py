"""Leave-future-out backtest (task C).

For each of the last N_TEST full local days D, build profiles from days < D only and score the
prediction for D's day type against D's actual per-slot values.

Usage (repo root):
  BICIKELJ_SRC=backend/src .venv/bin/python -I 04_backtest.py <daily.npz> <out_dir>
"""
import os
import sys
from datetime import date
from pathlib import Path

sys.path.insert(0, os.environ["BICIKELJ_SRC"])
import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402

from bicikelj_log.daytypes import DAY_TYPES, day_type  # noqa: E402
from bicikelj_log.typical import FIELDS, build_profiles  # noqa: E402

np.seterr(invalid="ignore", divide="ignore")
pd.set_option("display.width", 220)
pd.set_option("display.max_rows", 200)
npz, outdir = Path(sys.argv[1]), Path(sys.argv[2])
z = np.load(npz)
V, NP = z["V"], z["N"]
stations = list(z["stations"])
days = [date.fromisoformat(d) for d in z["days"]]
F, S, D, T = V.shape
DT = np.array([DAY_TYPES.index(day_type(d)) for d in days])
HOL = DAY_TYPES.index("holiday")
N_TEST = int(os.environ.get("N_TEST", 21))
# last day in the data is partial (download day) -> test days are the N_TEST full days before it
OFF = int(os.environ.get("TEST_END_OFFSET", 0))  # shift the test window back by OFF days
TEST = [b for b in range(D - 1 - N_TEST - OFF, D - 1 - OFF) if DT[b] != HOL]  # holidays skipped (too few to score)
print("test days", days[TEST[0]], "..", days[TEST[-1]], "n", len(TEST))

WEEKDAY = {0, 1, 2, 3, 4}
WEEKEND = {5, 6, HOL}


def own_set(t, mode):
    if mode == "dow":
        return {t}
    if mode == "tuethu":
        return {1, 2, 3} if t in (1, 2, 3) else {t}
    if mode == "monthu":
        return {0, 1, 2, 3} if t in (0, 1, 2, 3) else {t}
    if mode == "group":  # pool everything in the group
        return WEEKDAY if t in WEEKDAY else WEEKEND
    if mode == "all":
        return set(range(len(DAY_TYPES)))
    raise ValueError(mode)


def group_set(t, mode):
    if mode == "prod":
        return WEEKDAY if t in WEEKDAY else WEEKEND
    if mode == "all":
        return set(range(len(DAY_TYPES)))
    raise ValueError(mode)


def wstat(X, w, mask, stat="mean"):
    """X (F,S,W,T); w (W,); mask (W,) -> (F,S,T) weighted mean (or plain median) and n=Σw over days with data."""
    ww = (w * mask)[None, None, :, None]
    valid = ~np.isnan(X)
    n = (valid * ww).sum(2)
    if stat == "mean":
        m = np.nansum(np.where(valid, X, 0) * ww, 2) / n
    elif stat == "median":
        Xm = np.where(mask[None, None, :, None], X, np.nan)
        m = np.nanmedian(Xm, axis=2)
    else:
        raise ValueError(stat)
    m[n <= 0] = np.nan
    return m, n[0]


def smooth_slots(A, half):
    """nan-aware triangular smoothing along the last axis with half-width `half` slots."""
    if half <= 0:
        return A
    k = np.array([half + 1 - abs(i) for i in range(-half, half + 1)], dtype=float)
    valid = ~np.isnan(A)
    X = np.where(valid, A, 0.0)
    pad = [(0, 0)] * (A.ndim - 1) + [(half, half)]
    Xp, Vp = np.pad(X, pad, mode="wrap"), np.pad(valid.astype(float), pad, mode="wrap")
    num = sum(k[j] * Xp[..., j:j + A.shape[-1]] for j in range(len(k)))
    den = sum(k[j] * Vp[..., j:j + A.shape[-1]] for j in range(len(k)))
    out = num / den
    out[den == 0] = np.nan
    return out


def eb_K(X, types, w_days):
    """Empirical-Bayes K per field: sigma^2_within / tau^2_between over Mon-Fri types (unweighted)."""
    Ks = []
    for f in range(F):
        means, vars_, ns = [], [], []
        for t in range(5):
            sel = types == t
            if sel.sum() < 2:
                continue
            x = X[f][:, sel, :]
            means.append(np.nanmean(x, 1))
            vars_.append(np.nanvar(x, 1, ddof=1))
            ns.append((~np.isnan(x)).sum(1))
        means, vars_, ns = np.array(means), np.array(vars_), np.array(ns)
        sigma2 = np.nanmean(vars_)
        between = np.nanmean(np.nanvar(means, 0, ddof=1))
        nbar = np.nanmean(ns)
        tau2 = max(between - sigma2 / nbar, 1e-9)
        Ks.append(sigma2 / tau2)
    return np.array(Ks)


def predict(b, window=56, hl=21.0, K=2.0, own="dow", group="prod", stat="mean",
            dev_smooth=0, final_smooth=0, level=0.0, prior_shrink=None, K_field=None, asof_lag=0):
    t = DT[b]
    b = b - asof_lag  # build date (profile built asof_lag days before the target day)
    lo = max(0, b - window)
    idx = np.arange(lo, b)
    X = V[:, :, lo:b, :]
    w = 0.5 ** ((b - idx) / hl) if np.isfinite(hl) else np.ones(len(idx))
    types = DT[lo:b]
    own_m = np.isin(types, list(own_set(t, own)))
    grp_m = np.isin(types, list(group_set(t, group)))
    xo, n = wstat(X, w, own_m, stat)
    xg, ng = wstat(X, w, grp_m, stat)
    if prior_shrink is not None:  # hierarchical: shrink group prior towards the station's all-days slot mean
        xa, _ = wstat(X, w, np.ones_like(own_m), stat)
        xg = np.where(np.isnan(xg), xa, (ng * xg + prior_shrink * xa) / (ng + prior_shrink))
    dev = xo - xg
    if dev_smooth:
        dev = smooth_slots(dev, dev_smooth)
        n = smooth_slots(n, dev_smooth)
    if K_field is not None:
        Kf = K_field[:, None, None]
    elif K == "eb":
        Kf = eb_K(X, types, w)[:, None, None]
    else:
        Kf = K
    a = np.where(n > 0, n / (n + Kf), 0.0)
    pred = np.where(np.isnan(xg), xo, xg + a * np.nan_to_num(dev))
    if final_smooth:
        pred = smooth_slots(pred, final_smooth)
    if level:
        recent = slice(max(lo, b - 7), b)
        r = np.nanmean(V[:, :, recent, :], axis=(2, 3))
        whole = np.nanmean(X, axis=(2, 3))
        pred = pred + level * (r - whole)[:, :, None]
    pred[2:] = np.clip(pred[2:], 0, 1)
    return pred


def baseline_lag(b, lag):
    p = V[:, :, b - lag, :].copy()
    fb = predict(b)
    return np.where(np.isnan(p), fb, p)


VARIANTS = {
    "PROD (56d, hl21, K2, dow, wkday/wkend prior)": dict(),
    "B: station slot mean, all days, 56d no decay": dict(own="all", group="all", K=0, hl=np.inf),
    "B: same weekday last week": "lag7",
    "B: yesterday": "lag1",
    "B: dow mean, no decay, no shrink (K0)": dict(hl=np.inf, K=0),
    "B: weekday/weekend pooled only (K=inf)": dict(own="group"),
}
for K in (0, 1, 4, 8, 16, 32):
    VARIANTS[f"K={K}"] = dict(K=K)
VARIANTS["K=EB (sigma2/tau2, per field)"] = dict(K="eb")
for hl in (7, 14, 35, 70, np.inf):
    VARIANTS[f"half-life={hl}"] = dict(hl=hl)
for win in (14, 28, 42, 70):
    VARIANTS[f"window={win}"] = dict(window=win)
VARIANTS["window=28, hl=inf"] = dict(window=28, hl=np.inf)
VARIANTS["window=70, hl=inf"] = dict(window=70, hl=np.inf)
VARIANTS["pool Tue-Thu"] = dict(own="tuethu")
VARIANTS["pool Tue-Thu, K=4"] = dict(own="tuethu", K=4)
VARIANTS["dow offset smoothed +-2 slots"] = dict(dev_smooth=2)
VARIANTS["dow offset smoothed +-4 slots"] = dict(dev_smooth=4)
VARIANTS["dow offset smoothed +-4, K=1"] = dict(dev_smooth=4, K=1)
VARIANTS["final smoothing +-1 slot"] = dict(final_smooth=1)
VARIANTS["final smoothing +-2 slots"] = dict(final_smooth=2)
VARIANTS["median (unweighted)"] = dict(stat="median")
VARIANTS["median, K=8"] = dict(stat="median", K=8)
VARIANTS["hierarchical prior (group->all, K2)"] = dict(prior_shrink=2)
VARIANTS["level adj. last 7d (x1)"] = dict(level=1.0)
VARIANTS["level adj. last 7d (x0.5)"] = dict(level=0.5)
VARIANTS["K=8, hl=14"] = dict(K=8, hl=14)
VARIANTS["pool Mon-Thu"] = dict(own="monthu")
VARIANTS["K=EB, hl=14"] = dict(K="eb", hl=14)
VARIANTS["K=EB, final smooth +-1"] = dict(K="eb", final_smooth=1)
VARIANTS["K=inf, hl=14"] = dict(own="group", hl=14)
VARIANTS["K=inf, final smooth +-1"] = dict(own="group", final_smooth=1)
VARIANTS["PROD built 6 days earlier (planner look-ahead)"] = dict(asof_lag=6)
VARIANTS["K=EB built 6 days earlier"] = dict(K="eb", asof_lag=6)
VARIANTS["K=8, hl=35"] = dict(K=8, hl=35)
VARIANTS["K=EB, hl=7"] = dict(K="eb", hl=7)
VARIANTS["K=EB, hl=10"] = dict(K="eb", hl=10)
VARIANTS["K=EB, hl=14, final +-1"] = dict(K="eb", hl=14, final_smooth=1)
VARIANTS["K=EB, hl=14, level x0.5"] = dict(K="eb", hl=14, level=0.5)
VARIANTS["K=EB, hl=10, level x0.5"] = dict(K="eb", hl=10, level=0.5)
VARIANTS["K=EB, hl=21, level x0.5"] = dict(K="eb", level=0.5)
VARIANTS["PROD + level x0.5"] = dict(level=0.5)
VARIANTS["K=EB, hl=14, window 42"] = dict(K="eb", hl=14, window=42)
VARIANTS["K=8, final smooth +-1"] = dict(K=8, final_smooth=1)
VARIANTS["K=4, final smooth +-1"] = dict(K=4, final_smooth=1)
VARIANTS["K=8, dev smooth +-4"] = dict(K=8, dev_smooth=4)
VARIANTS["K=EB, dev smooth +-4, final +-1"] = dict(K="eb", dev_smooth=4, final_smooth=1)


def score(pred, b):
    Y = V[:, :, b, :]
    m = ~np.isnan(Y[0]) & ~np.isnan(pred[0])
    e = pred - Y
    return {
        "n": int(m.sum()),
        "bikes_MAE": float(np.abs(e[0][m]).mean()),
        "bikes_RMSE": float(np.sqrt((e[0][m] ** 2).mean())),
        "docks_MAE": float(np.abs(e[1][m]).mean()),
        "empty_Brier": float((e[2][m] ** 2).mean()),
        "full_Brier": float((e[3][m] ** 2).mean()),
    }, m


# ---- 1) exactness check: vectorised PROD == production build_profiles ----------------------
# rebuild the production SlotAccumulator output from the dense arrays (no pickle needed)
from bicikelj_log.typical import SlotKey, SlotValues  # noqa: E402
ii = np.argwhere(~np.isnan(V[0]))
daily = {SlotKey(stations[i], days[d], int(t)): SlotValues(*map(float, V[:, i, d, t])) for i, d, t in ii}
for b in (TEST[0], TEST[len(TEST) // 2], TEST[-1]):
    prof = build_profiles(daily, days[b])[DAY_TYPES[DT[b]]]
    mine = predict(b)
    diffs = []
    for i, sid in enumerate(stations):
        if sid not in prof.stations:
            continue
        for f, field in enumerate(FIELDS):
            ref = np.array([np.nan if x is None else x for x in prof.stations[sid][field]])
            both = ~np.isnan(ref) & ~np.isnan(mine[f, i])
            assert (np.isnan(ref) == np.isnan(mine[f, i])).all(), (sid, field)
            diffs.append(np.abs(ref[both] - mine[f, i][both]).max(initial=0))
    print(f"exactness vs production build_profiles on {days[b]}: max abs diff {max(diffs):.2e}")

# ---- 2) run variants ---------------------------------------------------------------------------
rows, masks = [], {}
preds_prod = {}
preds_cal = {}
CAL_VARIANTS = ["PROD (56d, hl21, K2, dow, wkday/wkend prior)", "K=EB, hl=14", "K=EB, hl=10, level x0.5", "K=EB, hl=14, final +-1"]
for name, cfg in VARIANTS.items():
    for b in TEST:
        if cfg == "lag7":
            p = baseline_lag(b, 7)
        elif cfg == "lag1":
            p = baseline_lag(b, 1)
        else:
            p = predict(b, **cfg)
        if name in CAL_VARIANTS:
            preds_cal.setdefault(name, {})[b] = p
        if name == "PROD (56d, hl21, K2, dow, wkday/wkend prior)":
            preds_prod[b] = p
            masks[b] = ~np.isnan(V[0, :, b, :]) & ~np.isnan(p[0])
        # score every variant on the PROD mask so the cells are identical
        Y = V[:, :, b, :]
        m = masks[b] & ~np.isnan(p[0])
        e = p - Y
        rows.append(dict(variant=name, day=days[b], dtype=DAY_TYPES[DT[b]], n=int(m.sum()), cover=m.sum() / masks[b].sum(),
                         bikes_MAE=np.abs(e[0][m]).mean(), bikes_RMSE=np.sqrt((e[0][m] ** 2).mean()),
                         docks_MAE=np.abs(e[1][m]).mean(), empty_Brier=(e[2][m] ** 2).mean(), full_Brier=(e[3][m] ** 2).mean()))
R = pd.DataFrame(rows)
R.to_csv(outdir / "backtest_per_day.csv", index=False)
metrics = ["bikes_MAE", "bikes_RMSE", "docks_MAE", "empty_Brier", "full_Brier"]
PROD = "PROD (56d, hl21, K2, dow, wkday/wkend prior)"
base = R[R.variant == PROD].set_index("day")[metrics]
summ = []
for name, g in R.groupby("variant", sort=False):
    g = g.set_index("day")[metrics]
    d = g - base
    row = {"variant": name}
    for mtr in metrics:
        row[mtr] = g[mtr].mean()
    row["dMAE_%"] = 100 * d["bikes_MAE"].mean() / base["bikes_MAE"].mean()
    row["dMAE_SE_%"] = 100 * d["bikes_MAE"].std(ddof=1) / np.sqrt(len(d)) / base["bikes_MAE"].mean()
    row["days_better_MAE"] = int((d["bikes_MAE"] < 0).sum())
    row["dEmptyBrier_%"] = 100 * d["empty_Brier"].mean() / base["empty_Brier"].mean()
    row["dEmptyBrier_SE_%"] = 100 * d["empty_Brier"].std(ddof=1) / np.sqrt(len(d)) / base["empty_Brier"].mean()
    row["dFullBrier_%"] = 100 * d["full_Brier"].mean() / base["full_Brier"].mean()
    row["cover"] = g.index.size and R[R.variant == name].cover.mean()
    summ.append(row)
SUM = pd.DataFrame(summ)
SUM.to_csv(outdir / "backtest_summary.csv", index=False)
print(SUM.round(4).to_string(index=False))

print("\nPROD and key variants by test-day type (bikes MAE / empty Brier):")
keyv = ["PROD (56d, hl21, K2, dow, wkday/wkend prior)", "B: station slot mean, all days, 56d no decay", "B: same weekday last week",
        "B: dow mean, no decay, no shrink (K0)", "B: weekday/weekend pooled only (K=inf)", "K=8", "K=EB (sigma2/tau2, per field)",
        "pool Tue-Thu", "final smoothing +-1 slot", "K=8, final smooth +-1"]
pt = R[R.variant.isin(keyv)].pivot_table(index="variant", columns="dtype", values="bikes_MAE", aggfunc="mean")
print(pt[[c for c in DAY_TYPES if c in pt.columns]].round(3).to_string())
pt = R[R.variant.isin(keyv)].pivot_table(index="variant", columns="dtype", values="empty_Brier", aggfunc="mean")
print(pt[[c for c in DAY_TYPES if c in pt.columns]].round(4).to_string())

# EB K values over test builds
ks = np.array([eb_K(V[:, :, max(0, b - 56):b, :], DT[max(0, b - 56):b], None) for b in TEST])
print("\nEB K per field (bikes, docks, p_empty, p_full), mean over builds:", ks.mean(0).round(2), "min", ks.min(0).round(2), "max", ks.max(0).round(2))

# ---- 3) calibration of PROD p_empty / p_full ---------------------------------------------------
cal = []
for b in TEST:
    m = masks[b]
    for f, name in ((2, "p_empty"), (3, "p_full")):
        p, y = preds_prod[b][f][m], V[f, :, b, :][m]
        cal.append(pd.DataFrame({"field": name, "p": p, "y": y}))
cal = pd.concat(cal)
cal["bin"] = pd.cut(cal.p, [-0.001, 0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.8, 1.0])
ct = cal.groupby(["field", "bin"], observed=True).agg(n=("y", "size"), mean_pred=("p", "mean"), observed=("y", "mean"))
print("\nCalibration of PROD probabilities (observed = mean slot fraction on the test day):")
print(ct.round(3).to_string())
for name in ("p_empty", "p_full"):
    c = cal[cal.field == name]
    clim = c.y.mean()
    bs = ((c.p - c.y) ** 2).mean()
    bs0 = ((clim - c.y) ** 2).mean()
    print(f"{name}: Brier {bs:.4f} vs constant-climatology {bs0:.4f} -> skill {1 - bs / bs0:.3f}; base rate {clim:.3f}")
# leave-one-day-out binned recalibration (fit on the other test days), for several variants
fine = np.linspace(0, 1, 21)
for vname, pv in preds_cal.items():
  for f, name in ((2, "p_empty"), (3, "p_full")):
    c = pd.concat([pd.DataFrame({"p": pv[b][f][masks[b]], "y": V[f, :, b, :][masks[b]], "day": b}) for b in TEST])
    c["fb"] = np.clip(np.digitize(c.p, fine) - 1, 0, 19)
    sums = c.groupby(["day", "fb"]).y.agg(["sum", "count"])
    totb = sums.groupby("fb").sum()
    own = sums.reindex(pd.MultiIndex.from_frame(c[["day", "fb"]])).values
    allb = totb.reindex(c.fb).values
    cnt = allb[:, 1] - own[:, 1]
    pc = np.where(cnt > 30, (allb[:, 0] - own[:, 0]) / np.maximum(cnt, 1), c.p)
    print(f"{vname} | {name}: Brier raw {((c.p - c.y) ** 2).mean():.4f} -> LODO-recalibrated {((pc - c.y) ** 2).mean():.4f}; "
          f"climatology(test-day mean, oracle) {((c.y.mean() - c.y) ** 2).mean():.4f}")
    if vname == PROD:
        rec = c.assign(pc=pc).groupby(pd.cut(c.p, [-0.001, 0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.8, 1.0]), observed=True)
        print(rec.agg(n=("y", "size"), raw=("p", "mean"), recal=("pc", "mean"), observed=("y", "mean")).round(3).to_string())
# frontend thresholds 0.1/0.3/0.6
for name in ("p_empty", "p_full"):
    c = cal[cal.field == name]
    for lo, hi in ((0, .1), (.1, .3), (.3, .6), (.6, 1.01)):
        s = c[(c.p >= lo) & (c.p < hi)]
        print(f"  {name} colour band [{lo},{hi}): cells {len(s)}, observed mean fraction {s.y.mean():.3f}, share of cells with y>=0.5 {(s.y >= .5).mean():.3f}")

# ---- 4) bikes+docks consistency of PROD -------------------------------------------------------
tot = np.concatenate([(preds_prod[b][0] + preds_prod[b][1])[masks[b]] - (V[0, :, b, :] + V[1, :, b, :])[masks[b]] for b in TEST])
print("\nPROD predicted bikes+docks minus actual bikes+docks: mean", tot.mean().round(3), "MAE", np.abs(tot).mean().round(3))

# ---- 5) nowcast: profile + live observation ----------------------------------------------------
print("\nNowcast (bikes): predict slot t from the live value h slots earlier, using PROD profile")
recs = []
for b in TEST:
    P, Y = preds_prod[b], V[:, :, b, :]
    Yprev = V[:, :, b - 1, :]
    Pprev = predict(b - 1)  # profile that was live yesterday (for leads crossing midnight)
    for h in (1, 2, 4, 8, 16, 32):
        for t in range(T):
            if t - h >= 0:
                o, po = Y[0, :, t - h], P[0, :, t - h]
                oe = Y[2, :, t - h]
            else:
                o, po = Yprev[0, :, T + t - h], Pprev[0, :, T + t - h]
                oe = Yprev[2, :, T + t - h]
            ok = masks[b][:, t] & ~np.isnan(o) & ~np.isnan(po)
            recs.append(pd.DataFrame({"day": b, "h": h, "t": t, "y": Y[0, ok, t], "p": P[0, ok, t], "o": o[ok], "po": po[ok],
                                      "ye": Y[2, ok, t], "pe": P[2, ok, t]}))
NC = pd.concat(recs, ignore_index=True)
NC["r_now"] = NC.o - NC.po
NC["r_t"] = NC.y - NC.p
out = []
for h, g in NC.groupby("h"):
    # leave-one-day-out slope through the origin
    num = g.groupby("day").apply(lambda x: (x.r_now * x.r_t).sum(), include_groups=False)
    den = g.groupby("day").apply(lambda x: (x.r_now ** 2).sum(), include_groups=False)
    alpha = {dd: (num.sum() - num[dd]) / (den.sum() - den[dd]) for dd in num.index}
    a = g.day.map(alpha)
    blend = g.p + a * g.r_now
    # empty probability: empirical P(empty) given live bikes bucket and profile p_empty bin, LODO
    gg = g.assign(bb=np.minimum(np.floor(g.o), 6), pb=np.floor(g.pe * 10).clip(0, 9))
    tab_sum = gg.groupby(["day", "bb", "pb"]).ye.agg(["sum", "count"])
    tot_ = tab_sum.groupby(["bb", "pb"]).sum()
    key = pd.MultiIndex.from_frame(gg[["day", "bb", "pb"]])
    own = tab_sum.reindex(key).values
    allv = tot_.reindex(pd.MultiIndex.from_frame(gg[["bb", "pb"]])).values
    cnt = allv[:, 1] - own[:, 1]
    pe_now = np.where(cnt > 20, (allv[:, 0] - own[:, 0]) / np.maximum(cnt, 1), gg.pe)
    out.append(dict(h_min=h * 15, n=len(g), alpha=np.mean(list(alpha.values())),
                    MAE_profile=(g.p - g.y).abs().mean(), MAE_persistence=(g.o - g.y).abs().mean(), MAE_blend=(blend - g.y).abs().mean(),
                    Brier_empty_profile=((g.pe - g.ye) ** 2).mean(), Brier_empty_nowcast=((pe_now - g.ye) ** 2).mean()))
NCs = pd.DataFrame(out)
NCs.to_csv(outdir / "nowcast.csv", index=False)
print(NCs.round(4).to_string(index=False))
