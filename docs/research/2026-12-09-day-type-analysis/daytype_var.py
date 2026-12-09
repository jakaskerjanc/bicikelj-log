from pathlib import Path
import sys, pickle, json, gzip
from datetime import date, timedelta
import numpy as np
sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend" / "src"))
from bicikelj_log.daytypes import day_type, special_day, DayType as D
SP = sys.argv[1]
daily = pickle.load(open(f"{SP}/daily.pkl", "rb"))
meta = json.loads(gzip.decompress(open(f"{SP}/pub/meta.json", "rb").read()))
names = {s["id"]: s["name"] for s in meta["stations"]}
cap = {s["id"]: s["capacity"] for s in meta["stations"]}
days = [date(2026, 10, 1) + timedelta(i) for i in range(68)]  # to Dec 7 (Dec 8 partial)
days = [d for d in days if day_type(d) != D.HOLIDAY and special_day(d) is None]
H0, H1 = 6, 23
rng = np.random.default_rng(0)
GROUPS = {"weekday": [D.MON, D.TUE, D.WED, D.THU, D.FRI], "weekend": [D.SAT, D.SUN]}
NPERM = 4000

def station_rows(sid):
    rows, labels = [], []
    for d in days:
        b = [daily.get((sid, d, s)) for s in range(H0 * 4, H1 * 4)]
        if sum(v is None for v in b) > 8:
            continue
        x = np.array([np.nan if v is None else v.bikes for v in b])
        # fill small gaps by carrying forward/back
        idx = np.where(~np.isnan(x))[0]
        x = np.interp(np.arange(len(x)), idx, x[idx])
        hourly = x.reshape(-1, 4).mean(1)
        move = np.abs(np.diff(x)).sum()
        rows.append((hourly, move)); labels.append(day_type(d))
    return rows, labels

def fstat(Y, lab, types):
    grand = Y.mean(0)
    between = within = 0.0
    for t in types:
        g = Y[lab == t]
        m = g.mean(0)
        between += len(g) * ((m - grand) ** 2).sum()
        within += ((g - m) ** 2).sum()
    T, N = len(types), len(Y)
    return (between / (T - 1)) / (within / (N - T))

def test(Y, lab, types):
    obs = fstat(Y, lab, types)
    perm = np.array([fstat(Y, rng.permutation(lab), types) for _ in range(NPERM)])
    return obs, (1 + (perm >= obs).sum()) / (NPERM + 1)

def bh(ps):
    ps = np.array(ps); n = len(ps); o = np.argsort(ps)
    q = ps[o] * n / np.arange(1, n + 1)
    q = np.minimum.accumulate(q[::-1])[::-1]
    out = np.empty(n); out[o] = np.minimum(q, 1); return out

res = []
for sid in sorted(names, key=int):
    rows, labels = station_rows(sid)
    lab = np.array([str(l) for l in labels])
    for gname, types in GROUPS.items():
        tys = [str(t) for t in types]
        m = np.isin(lab, tys)
        if m.sum() < 3 * len(tys): continue
        Yc = np.stack([r[0] for r, k in zip(rows, m) if k]); Ym = np.array([[r[1]] for r, k in zip(rows, m) if k])
        L = lab[m]
        _, p_curve = test(Yc, L, tys)
        _, p_move = test(Ym, L, tys)
        means = {t: Yc[L == t].mean(0) for t in tys}
        mv = {t: Ym[L == t].mean() for t in tys}
        # biggest pairwise gap in the curve (hour of it)
        best = max(((abs(means[a] - means[b]).max(), a, b, H0 + int(abs(means[a] - means[b]).argmax()))
                    for i, a in enumerate(tys) for b in tys[i + 1:]))
        res.append(dict(sid=sid, g=gname, p_curve=p_curve, p_move=p_move, gap=best, mv=mv,
                        n={t: int((L == t).sum()) for t in tys}))
for gname in GROUPS:
    rs = [r for r in res if r["g"] == gname]
    qc, qm = bh([r["p_curve"] for r in rs]), bh([r["p_move"] for r in rs])
    for r, a, b in zip(rs, qc, qm): r["q_curve"], r["q_move"] = a, b
    print(f"\n=== {gname}: {len(rs)} stations; days per type {rs[0]['n']}")
    print(f"q<0.1  curve differs: {sum(qc < .1)}   movement differs: {sum(qm < .1)}")
    print(f"p<0.05 curve: {sum(r['p_curve'] < .05 for r in rs)}  movement: {sum(r['p_move'] < .05 for r in rs)}  (expected by chance ~{len(rs)*.05:.0f})")
    rs.sort(key=lambda r: min(r["q_curve"], r["q_move"]))
    for r in rs[:12]:
        g = r["gap"]
        mv = " ".join(f"{t}:{v:.0f}" for t, v in r["mv"].items())
        print(f"{r['sid']:>3} {names[r['sid']][:32]:32} cap{cap[r['sid']]:>3} q_curve={r['q_curve']:.3f} q_move={r['q_move']:.3f} "
              f"maxgap {g[0]:.1f} bikes ({g[1]} vs {g[2]} @{g[3]}h) | movement/day {mv}")
pickle.dump(res, open(f"{SP}/daytype_var.pkl", "wb"))
