"""Typical-availability math. Pure functions, no I/O.

raw JSONL lines -> SlotAccumulator -> daily slot values -> build_profiles()
-> profile_document() / meta_document().
"""
import json
from bisect import bisect_right
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from typing import NamedTuple
from zoneinfo import ZoneInfo

from .daytypes import (
    DAY_TYPES, WEEKDAY_TYPES, DayType, day_type, special_day, upcoming_holidays, upcoming_special_days,
)

TZ = ZoneInfo("Europe/Ljubljana")
WINDOW_DAYS = 56
HALF_LIFE_DAYS = 14
# K in the spec: pseudo-days of evidence the weekday/weekend prior is worth. Estimated from the data
# each night (empirical Bayes, see empirical_k); K_FALLBACK is used when there is too little data.
K_FALLBACK = 8.0
K_MIN, K_MAX = 2.0, 1000.0
# Per-station K: share of a station's own between-day-type variance (τ²) in its K; the rest is the
# system's τ² for the same group (weekday or weekend). Tuned in the backtest, see
# docs/superpowers/specs/2026-12-09-per-station-k-design.md.
STATION_K_WEIGHT = 0.5
# Calibration (review §3.2): refit every night on the previous CAL_DAYS days' outcomes.
CAL_DAYS = 21
CAL_BINS = 20
CAL_MIN_PAIRS = 1000  # per field; fewer and the raw probabilities are published
CAL_MIN_BIN = 100  # a bin with fewer pairs is pooled with the next one (the last into the previous)
# Nowcast lookup table (review §4.6): P(empty | live count now, profile p at t, lead), from the same
# leave-future-out rebuilds as the calibration.
NOWCAST_LEADS = (1, 2, 4, 8, 16, 32)  # in slots: 15 min ... 8 h
NOWCAST_MAX_COUNT = 6  # live counts of 6 or more share a bucket
NOWCAST_MIN_CELL = 30  # fewer observations and the cell is published as null
SLOT_MINUTES = 15
SLOTS_PER_DAY = 24 * 60 // SLOT_MINUTES
FIELDS = ("bikes", "docks", "p_empty", "p_full")
# Typical spread (review §3.6): 10th and 90th percentile of the daily values, whole bikes / docks.
SPREAD_FIELDS = ("bikes_p10", "bikes_p90", "docks_p10", "docks_p90")
SPREAD_MIN_DAYS = 5  # fewer days with data in the station's group and the spread is null
# A station whose own Σ w is below this share of the system's is flagged low-confidence (review §3.8).
LOW_CONFIDENCE_SHARE = 0.5
_DECIMALS = {"bikes": 1, "docks": 1, "p_empty": 2, "p_full": 2} | dict.fromkeys(SPREAD_FIELDS, 0)


class SlotKey(NamedTuple):
    station_id: str
    day: date  # local (Europe/Ljubljana) date
    slot: int


class SlotValues(NamedTuple):
    bikes: float
    docks: float
    p_empty: float
    p_full: float


DailySlots = dict[SlotKey, SlotValues]


@dataclass(frozen=True)
class Recipe:
    """The statistical choices behind a build; PRODUCTION is what the nightly job publishes."""
    window_days: int = WINDOW_DAYS
    half_life_days: float = HALF_LIFE_DAYS
    k: float | None = None  # None: empirical Bayes per field, K_FALLBACK without enough data
    # Empirical-Bayes K per station and group, with this share of the station's own τ² (None: one K
    # for every station). Ignored when k is fixed.
    station_k_weight: float | None = STATION_K_WEIGHT
    smooth_probabilities: bool = True  # [1, 2, 1] over neighbouring slots
    calibrate: bool = True  # map p_empty / p_full to observed frequencies (build_calibrated)
    special_days: bool = True  # leave daytypes.special_day() dates out of training


PRODUCTION = Recipe()
# The recipe published until 2026-12 (spec 2026-09-23), kept for the backtest and the golden test.
LEGACY = Recipe(half_life_days=21, k=2.0, smooth_probabilities=False, calibrate=False, special_days=False)
# The recipe published from 2026-12-08 to 2026-12-09: one K for every station.
GLOBAL_K = Recipe(station_k_weight=None)


def local_slot(ts: int) -> tuple[date, int]:
    t = datetime.fromtimestamp(ts, TZ)
    return t.date(), (t.hour * 60 + t.minute) // SLOT_MINUTES


def parse_status_line(line: bytes | str) -> tuple[str, int, float, float, bool]:
    """(station_id, ts, bikes, docks, usable) of one raw status line; usable = installed and renting.
    Raises ValueError, KeyError or TypeError on a bad line."""
    r = json.loads(line)
    usable = bool(r["is_installed"]) and bool(r["is_renting"])
    return str(r["station_id"]), int(r["ts"]), float(r["bikes"]), float(r["docks"]), usable


@dataclass(slots=True)  # ~0.5 M instances for the whole window; slots halve memory
class _SlotSums:
    bikes: float = 0.0
    docks: float = 0.0
    empty_polls: int = 0
    full_polls: int = 0
    polls: int = 0

    def mean(self) -> SlotValues:
        n = self.polls
        return SlotValues(self.bikes / n, self.docks / n, self.empty_polls / n, self.full_polls / n)


class SlotAccumulator:
    """Step 1: fold raw status lines into per-(station, local day, slot) values."""

    def __init__(self, *, drop_dead: bool = True) -> None:
        self._sums: dict[SlotKey, _SlotSums] = {}
        self._drop_dead = drop_dead
        self.rows_read = 0
        self.bad_lines = 0
        self.dead_polls = 0  # renting, but 0 bikes and 0 docks: a dead sensor (review §3.7)

    def add_lines(self, lines: Iterable[bytes | str]) -> None:
        """Add one raw file's lines. Dedupe is per call: a ts lives in exactly one UTC-day file."""
        seen: set[tuple[str, int]] = set()
        for line in lines:
            if not line.strip():
                continue
            try:
                station_id, ts, bikes, docks, usable = parse_status_line(line)
                day, slot = local_slot(ts)
            except (ValueError, KeyError, TypeError, OverflowError, OSError):
                self.bad_lines += 1
                continue
            if (station_id, ts) in seen:
                continue
            seen.add((station_id, ts))
            self.rows_read += 1
            if not usable:
                continue
            if bikes == 0 and docks == 0:
                self.dead_polls += 1
                if self._drop_dead:
                    continue
            s = self._sums.setdefault(SlotKey(station_id, day, slot), _SlotSums())
            s.bikes += bikes
            s.docks += docks
            s.empty_polls += bikes == 0
            s.full_polls += docks == 0
            s.polls += 1

    def daily_values(self) -> DailySlots:
        return {k: s.mean() for k, s in self._sums.items()}


def window_days(today: date, length: int = WINDOW_DAYS) -> list[date]:
    """Local days [today-length, today-1], oldest first. Today is never included."""
    return [today - timedelta(days=i) for i in range(length, 0, -1)]


def weight(day: date, build_date: date, half_life: float = HALF_LIFE_DAYS) -> float:
    return 0.5 ** ((build_date - day).days / half_life)


def shrink(n: float, x_d: float | None, prior: float | None, k: float) -> float | None:
    """Spec formula: (n·x_d + K·x_prior) / (n + K), falling back to whichever side exists."""
    if n <= 0 or x_d is None:
        return prior
    if prior is None:
        return x_d
    return (n * x_d + k * prior) / (n + k)


def smooth_121(values: list[float | None]) -> list[float | None]:
    """[1, 2, 1] kernel over neighbouring slots, ignoring missing neighbours; a missing slot stays missing."""
    out: list[float | None] = []
    last = len(values) - 1
    for i, v in enumerate(values):
        if v is None:
            out.append(None)
            continue
        num, den = 2 * v, 2
        for j in (i - 1, i + 1):
            if 0 <= j <= last and (x := values[j]) is not None:
                num += x
                den += 1
        out.append(num / den)
    return out


def _variance_parts(samples: Mapping[tuple[str, int, str], list[SlotValues]]) -> dict[str, tuple[float, float]] | None:
    """Per field (σ², τ²): σ² is the mean within-type day-to-day variance; τ² is the variance of the type
    means across types, minus the part of it that is just σ² / n̄ noise (can be negative). None when
    there is too little data for any field.

    samples[(station, slot, day type)] = that cell's daily values (unweighted).
    """
    parts: dict[str, tuple[float, float]] = {}
    for f, field in enumerate(FIELDS):
        var_sum, var_n, count_sum, count_n = 0.0, 0, 0, 0
        cell_means: dict[tuple[str, int], list[float]] = {}
        for (sid, slot, _), values in samples.items():
            n = len(values)
            if n == 0:
                continue
            xs = [v[f] for v in values]
            m = sum(xs) / n
            cell_means.setdefault((sid, slot), []).append(m)
            count_sum += n
            count_n += 1
            if n >= 2:
                var_sum += sum((x - m) ** 2 for x in xs) / (n - 1)
                var_n += 1
        between = [
            sum((m - mu) ** 2 for m in ms) / (len(ms) - 1)
            for ms in cell_means.values() if len(ms) >= 2
            for mu in [sum(ms) / len(ms)]
        ]
        if var_n == 0 or not between:
            return None
        sigma2 = var_sum / var_n
        parts[field] = (sigma2, sum(between) / len(between) - sigma2 / (count_sum / count_n))
    return parts


def _k(sigma2: float, tau2: float) -> float:
    return min(K_MAX, max(K_MIN, sigma2 / max(tau2, 1e-9)))


def empirical_k(samples: Mapping[tuple[str, int, str], list[SlotValues]]) -> dict[str, float] | None:
    """Empirical-Bayes K = σ² / τ² per field over the samples' day types (review §3.1, eb_K()).

    samples[(station, slot, day type)] = that cell's daily values in the window (unweighted).
    σ² is the mean within-type day-to-day variance; τ² is the variance of the type means across the
    day types, minus the part of it that is just σ² / n̄ noise. None when there is too little data.
    """
    parts = _variance_parts(samples)
    return None if parts is None else {f: _k(sigma2, tau2) for f, (sigma2, tau2) in parts.items()}


def station_k(
    samples_by_group: Mapping[str, Mapping[tuple[str, int, str], list[SlotValues]]],
    own_weight: float, fallback: Mapping[str, float],
) -> dict[str, dict[str, dict[str, float]]]:
    """K per station, group ("weekday" / "weekend") and field: σ²_station / τ̂², where
    τ̂² = own_weight · τ²_station + (1 − own_weight) · τ²_system (the system's, clipped at 0, for the same
    group). A station whose day types differ for real gets a small K and keeps its own day-type shapes;
    one whose day types differ only by noise stays pooled. Without enough data: the system's K for the
    group, or `fallback` without that either.

    samples_by_group[group][(station, slot, day type)] = that cell's daily values in the window.
    """
    out: dict[str, dict[str, dict[str, float]]] = {}
    for group, samples in samples_by_group.items():
        system = _variance_parts(samples)
        system_k = fallback if system is None else {f: _k(s2, t2) for f, (s2, t2) in system.items()}
        by_station: dict[str, dict[tuple[str, int, str], list[SlotValues]]] = {}
        for key, values in samples.items():
            by_station.setdefault(key[0], {})[key] = values
        for sid, own_samples in by_station.items():
            own = _variance_parts(own_samples) if system is not None else None
            if own is None:
                ks = dict(system_k)
            else:
                ks = {f: _k(sigma2, own_weight * tau2 + (1 - own_weight) * max(system[f][1], 0.0))
                      for f, (sigma2, tau2) in own.items()}
            out.setdefault(sid, {})[group] = ks
    return out


@dataclass
class Profile:
    days_used: float
    # station_id -> field -> SLOTS_PER_DAY values (None = no data)
    stations: dict[str, dict[str, list[float | None]]]


@dataclass
class Calibration:
    """Monotone map raw p -> observed frequency: linear between knots, flat beyond the ends."""
    x: list[float]  # knots: mean raw p of each non-empty bin, increasing
    y: list[float]  # observed frequency there, non-decreasing
    n: list[int]  # pairs per bin

    def __call__(self, p: float | None) -> float | None:
        if p is None:
            return None
        i = bisect_right(self.x, p)
        if i == 0:
            return self.y[0]
        if i == len(self.x):
            return self.y[-1]
        x0, x1, y0, y1 = self.x[i - 1], self.x[i], self.y[i - 1], self.y[i]
        return y0 + (y1 - y0) * (p - x0) / (x1 - x0)


def fit_calibration(pairs: Iterable[tuple[float, float]]) -> Calibration | None:
    """CAL_BINS equal-width bins of raw p, then pool-adjacent-violators so the map is monotone."""
    sums = [[0.0, 0.0, 0] for _ in range(CAL_BINS)]  # Σp, Σy, n
    for p, y in pairs:
        b = sums[min(CAL_BINS - 1, max(0, int(p * CAL_BINS)))]
        b[0] += p
        b[1] += y
        b[2] += 1
    if sum(b[2] for b in sums) < CAL_MIN_PAIRS:
        return None
    pooled: list[list[float]] = []  # bins with at least CAL_MIN_BIN pairs
    carry = [0.0, 0.0, 0]
    for sp, sy, n in sums:
        carry = [carry[0] + sp, carry[1] + sy, carry[2] + n]
        if carry[2] >= CAL_MIN_BIN:
            pooled.append(carry)
            carry = [0.0, 0.0, 0]
    if carry[2]:
        if pooled:
            pooled[-1] = [a + b for a, b in zip(pooled[-1], carry, strict=True)]
        else:
            pooled.append(carry)
    blocks: list[list] = []  # [Σy, n, [(x, n) of member bins]]
    for sp, sy, n in pooled:
        blocks.append([sy, n, [(sp / n, int(n))]])
        while len(blocks) >= 2 and blocks[-2][0] / blocks[-2][1] > blocks[-1][0] / blocks[-1][1]:
            sy2, n2, m2 = blocks.pop()
            blocks[-1][0] += sy2
            blocks[-1][1] += n2
            blocks[-1][2] += m2
    xs, ys, ns = [], [], []
    for sy, n, members in blocks:
        for x, m in members:
            xs.append(x)
            ys.append(sy / n)
            ns.append(m)
    return Calibration(xs, ys, ns)


class ProfileSet(dict[str, Profile]):
    """One build's profiles by day type, plus what the build estimated along the way."""

    def __init__(self, profiles: Mapping[str, Profile], *, k: Mapping[str, float]) -> None:
        super().__init__(profiles)
        self.k = dict(k)  # shrinkage K per field: the system's, from Mon–Fri (and every holiday's K)
        # station -> group ("weekday" / "weekend") -> field -> K, when the recipe estimates K per station
        self.station_k: dict[str, dict[str, dict[str, float]]] = {}
        self.station_k_weight: float | None = None  # the recipe's, when station_k was estimated
        self.calibration: dict[str, Calibration | None] = {"p_empty": None, "p_full": None}
        self.calibration_days: list[date] = []  # days whose outcomes the calibration was fitted on
        self.nowcast: dict | None = None  # see fit_nowcast
        self.station_days_used: dict[str, float] = {}  # Σ w over the window days the station had data
        self.days_used = 0.0  # the same for the system: Σ w over the days any station had data


class _WeightedSum:
    __slots__ = ("total_weight", "sums")

    def __init__(self) -> None:
        self.total_weight = 0.0
        self.sums = [0.0] * len(FIELDS)

    def add(self, w: float, v: SlotValues) -> None:
        self.total_weight += w
        for i, x in enumerate(v):
            self.sums[i] += w * x

    def mean(self) -> SlotValues | None:
        if self.total_weight <= 0:
            return None
        return SlotValues(*(x / self.total_weight for x in self.sums))


def _prior_group(dt: DayType) -> str:
    """Pooled group whose average is the shrinkage prior for dt."""
    return "weekday" if dt in WEEKDAY_TYPES else "weekend"


def build_profiles(
    daily: DailySlots, build_date: date, recipe: Recipe = PRODUCTION, *,
    since: date | None = None, only: DayType | None = None,
) -> ProfileSet:
    """Steps 2-3: recency-weighted, shrunk estimate per (station, day type, slot), before calibration.

    since: ignore days before it (the start of what the nightly job loaded).
    only: compute just this day type's profile (others stay empty); used to fit the calibration.
    """
    window = {d: (day_type(d), weight(d, build_date, recipe.half_life_days))
              for d in window_days(build_date, recipe.window_days)
              if (since is None or d >= since) and (not recipe.special_days or special_day(d) is None)}
    wanted = DAY_TYPES if only is None else {only, DayType.SUN} if only == DayType.HOLIDAY else {only}
    by_type: dict[tuple[str, str, int], _WeightedSum] = {}
    by_group: dict[tuple[str, str, int], _WeightedSum] = {}
    # (station, slot, day type) -> daily values, per group, for the empirical-Bayes K (holidays: too few)
    k_samples: dict[str, dict[tuple[str, int, str], list[SlotValues]]] = {"weekday": {}, "weekend": {}}
    group_samples: dict[tuple[str, str, int], list[tuple[float, float, float]]] = {}  # (w, bikes, docks)
    days_seen: set[date] = set()  # days with data; see days_used below
    station_days: dict[str, set[date]] = {}
    stations: set[str] = set()
    for (sid, day, slot), v in daily.items():
        info = window.get(day)
        if info is None:
            continue
        dt, w = info
        by_type.setdefault((sid, dt, slot), _WeightedSum()).add(w, v)
        by_group.setdefault((sid, _prior_group(dt), slot), _WeightedSum()).add(w, v)
        if recipe.k is None and dt != DayType.HOLIDAY:
            k_samples[_prior_group(dt)].setdefault((sid, slot, dt), []).append(v)
        if only is None:
            group_samples.setdefault((sid, _prior_group(dt), slot), []).append((w, v.bikes, v.docks))
        days_seen.add(day)
        station_days.setdefault(sid, set()).add(day)
        stations.add(sid)
    if recipe.k is not None:
        k = dict.fromkeys(FIELDS, recipe.k)
    else:
        k = empirical_k(k_samples["weekday"]) or dict.fromkeys(FIELDS, K_FALLBACK)

    # Σ w over the window's days of each type that have data (spec: days_used).
    # A day with no usable poll at all (logger outage) adds no evidence, so it
    # doesn't count; this is what makes days_used grow ~1/week after deploy.
    days_used = {dt: 0.0 for dt in DAY_TYPES}
    for day in days_seen:
        dt, w = window[day]
        days_used[dt] += w

    profiles = ProfileSet({dt: Profile(days_used=days_used[dt], stations={}) for dt in DAY_TYPES}, k=k)
    if recipe.k is None and recipe.station_k_weight is not None:
        profiles.station_k = station_k(k_samples, recipe.station_k_weight, k)
        profiles.station_k_weight = recipe.station_k_weight
    profiles.days_used = sum(days_used.values())
    profiles.station_days_used = {sid: sum(window[d][1] for d in ds) for sid, ds in station_days.items()}
    quantiles: dict[tuple[str, str, int], tuple[float, float, float, float] | None] = {}
    empty = _WeightedSum()
    for sid in stations:
        for dt in DAY_TYPES:  # "holiday" is last, so its prior ("sun") is already final
            if dt not in wanted:
                continue
            out = {f: [None] * SLOTS_PER_DAY for f in FIELDS}
            # Holidays are shrunk toward Sunday with the system K: their difference from Sunday is not
            # part of any per-station estimate.
            kk = k if dt == DayType.HOLIDAY else profiles.station_k.get(sid, {}).get(_prior_group(dt), k)
            for slot in range(SLOTS_PER_DAY):
                own_sum = by_type.get((sid, dt, slot), empty)
                own_mean = own_sum.mean()
                group_mean = by_group.get((sid, _prior_group(dt), slot), empty).mean()
                for f in FIELDS:
                    if dt == DayType.HOLIDAY:
                        prior = profiles[DayType.SUN].stations[sid][f][slot]
                    else:
                        prior = getattr(group_mean, f, None)
                    out[f][slot] = shrink(own_sum.total_weight, getattr(own_mean, f, None), prior, kk[f])
            if only is None:
                _add_spread(out, sid, _prior_group(dt), group_samples, by_group, quantiles)
            profiles[dt].stations[sid] = out
    if recipe.smooth_probabilities:  # after shrinking: the holiday prior is Sunday's unsmoothed values
        for profile in profiles.values():
            for out in profile.stations.values():
                out["p_empty"] = smooth_121(out["p_empty"])
                out["p_full"] = smooth_121(out["p_full"])
    return profiles


def weighted_quantile(samples: list[tuple[float, float]], q: float) -> float:
    """Smallest value whose cumulative weight reaches q of the total; samples are (weight, value)."""
    ordered = sorted(samples, key=lambda wv: wv[1])
    target = q * sum(w for w, _ in ordered)
    acc = 0.0
    for w, v in ordered:
        acc += w
        if acc >= target - 1e-12:
            return v
    return ordered[-1][1]


def _add_spread(out, sid, group, group_samples, by_group, quantiles) -> None:
    """p10/p90 of the group's daily values, shifted so they sit around this profile's own estimate."""
    for f in SPREAD_FIELDS:
        out[f] = [None] * SLOTS_PER_DAY
    for slot in range(SLOTS_PER_DAY):
        key = (sid, group, slot)
        if key not in quantiles:
            samples = group_samples.get(key, [])
            if len(samples) < SPREAD_MIN_DAYS:
                quantiles[key] = None
            else:
                bikes = [(w, b) for w, b, _ in samples]
                docks = [(w, d) for w, _, d in samples]
                quantiles[key] = (weighted_quantile(bikes, 0.1), weighted_quantile(bikes, 0.9),
                                  weighted_quantile(docks, 0.1), weighted_quantile(docks, 0.9))
        qs = quantiles[key]
        mean = by_group[key].mean() if qs is not None else None
        if qs is None or mean is None:
            continue
        for i, field in enumerate(("bikes", "docks")):
            x = out[field][slot]
            if x is None:
                continue
            shift = x - mean[i]
            lo = max(0.0, qs[2 * i] + shift)
            out[f"{field}_p10"][slot] = lo
            out[f"{field}_p90"][slot] = max(lo, qs[2 * i + 1] + shift)


def calibration_pairs(daily: DailySlots, day: date, profile: Profile) -> dict[str, list[tuple[float, float]]]:
    """(predicted p, observed share of polls) for every station-slot of `day` that has both."""
    pairs: dict[str, list[tuple[float, float]]] = {"p_empty": [], "p_full": []}
    for sid, values in profile.stations.items():
        for slot in range(SLOTS_PER_DAY):
            actual = daily.get(SlotKey(sid, day, slot))
            if actual is None:
                continue
            for f in ("p_empty", "p_full"):
                p = values[f][slot]
                if p is not None:
                    pairs[f].append((p, getattr(actual, f)))
    return pairs


def build_calibrated(daily: DailySlots, today: date, recipe: Recipe = PRODUCTION) -> ProfileSet:
    """What the nightly job publishes: build_profiles, then p_empty / p_full mapped to observed frequencies.

    The map is fitted leave-future-out: for each of the CAL_DAYS days before today, the profile that
    would have been built that morning (from the data the job loaded, i.e. never before
    today - window_days) is compared with that day's outcome. Holidays are left out.
    """
    profiles = build_profiles(daily, today, recipe)
    if not recipe.calibrate:
        return profiles
    since = today - timedelta(days=recipe.window_days)
    pairs: dict[str, list[tuple[float, float]]] = {"p_empty": [], "p_full": []}
    past_profiles: dict[date, Profile] = {}
    for day in window_days(today, CAL_DAYS):
        dt = day_type(day)
        if dt == DayType.HOLIDAY or (recipe.special_days and special_day(day) is not None):
            continue
        past = past_profiles[day] = build_profiles(daily, day, recipe, since=since, only=dt)[dt]
        got = calibration_pairs(daily, day, past)
        if got["p_empty"]:
            profiles.calibration_days.append(day)
        for f in pairs:
            pairs[f].extend(got[f])
    for f in pairs:
        cal = profiles.calibration[f] = fit_calibration(pairs[f])
        if cal is None:
            continue
        for profile in profiles.values():
            for values in profile.stations.values():
                values[f] = [cal(p) for p in values[f]]
    profiles.nowcast = fit_nowcast(daily, past_profiles, profiles.calibration)
    return profiles


def fit_nowcast(
    daily: DailySlots, past_profiles: Mapping[date, Profile], calibration: Mapping[str, Calibration | None],
) -> dict:
    """Observed share of empty (full) polls at slot t, by lead, live count at t - lead and profile decile.

    past_profiles[D] is the profile that would have been published for D (before calibration); its p is
    calibrated with today's map, as the frontend will see it. The "live" count is the slot mean at
    t - lead (on the previous day when that crosses midnight), floored and capped at NOWCAST_MAX_COUNT.
    Result: {"leads_min": [...], "p_empty": [lead][count 0..6][decile 0..9], "p_full": ...}; a cell with
    fewer than NOWCAST_MIN_CELL observations is None.
    """
    buckets = NOWCAST_MAX_COUNT + 1
    sums = {f: [[[0.0] * 10 for _ in range(buckets)] for _ in NOWCAST_LEADS] for f in ("p_empty", "p_full")}
    counts = {f: [[[0] * 10 for _ in range(buckets)] for _ in NOWCAST_LEADS] for f in ("p_empty", "p_full")}
    live_field = {"p_empty": 0, "p_full": 1}  # bikes predict emptiness, docks fullness
    for day, profile in past_profiles.items():
        yesterday = day - timedelta(days=1)
        for sid, values in profile.stations.items():
            preds = {}
            for f in ("p_empty", "p_full"):
                cal = calibration.get(f)
                preds[f] = values[f] if cal is None else [cal(p) for p in values[f]]
            for t in range(SLOTS_PER_DAY):
                actual = daily.get(SlotKey(sid, day, t))
                if actual is None:
                    continue
                for li, lead in enumerate(NOWCAST_LEADS):
                    s = t - lead
                    live = daily.get(SlotKey(sid, day, s) if s >= 0 else SlotKey(sid, yesterday, s + SLOTS_PER_DAY))
                    if live is None:
                        continue
                    for f in ("p_empty", "p_full"):
                        p = preds[f][t]
                        if p is None:
                            continue
                        b = min(NOWCAST_MAX_COUNT, int(live[live_field[f]]))
                        d = min(9, int(p * 10))
                        sums[f][li][b][d] += getattr(actual, f)
                        counts[f][li][b][d] += 1
    table: dict = {"leads_min": [lead * SLOT_MINUTES for lead in NOWCAST_LEADS], "max_count": NOWCAST_MAX_COUNT}
    for f in ("p_empty", "p_full"):
        table[f] = [
            [[round(sm / n, 3) if n >= NOWCAST_MIN_CELL else None for sm, n in zip(srow, nrow, strict=True)]
             for srow, nrow in zip(slead, nlead, strict=True)]
            for slead, nlead in zip(sums[f], counts[f], strict=True)
        ]
    return table


def _calibration_meta(profiles: ProfileSet) -> dict:
    days = profiles.calibration_days

    def one(cal: Calibration | None) -> dict | None:
        if cal is None:
            return None
        return {"x": [round(x, 4) for x in cal.x], "y": [round(y, 4) for y in cal.y], "n": cal.n}

    return {
        "method": "binned isotonic, refitted nightly on the previous days' outcomes",
        "from": days[0].isoformat() if days else None,
        "to": days[-1].isoformat() if days else None,
        "days": len(days),
        "p_empty": one(profiles.calibration["p_empty"]),
        "p_full": one(profiles.calibration["p_full"]),
    }


def _round(field: str, values: list[float | None]) -> list[float | int | None]:
    d = _DECIMALS[field]
    if d == 0:
        return [None if v is None else round(v) for v in values]  # ints: "3", not "3.0"
    return [None if v is None else round(v, d) for v in values]


def profile_document(name: str, profile: Profile, station_ids: Iterable[str]) -> dict:
    nulls = [None] * SLOTS_PER_DAY
    stations = {}
    for sid in station_ids:
        values = profile.stations.get(sid, {})
        stations[sid] = {f: _round(f, values.get(f, nulls)) for f in FIELDS + SPREAD_FIELDS}
    return {"profile": name, "days_used": round(profile.days_used, 1), "stations": stations}


def meta_document(profiles: ProfileSet, stations: list[dict], generated_at: datetime) -> dict:
    return {
        "generated_at": generated_at.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "timezone": TZ.key,
        "slot_minutes": SLOT_MINUTES,
        "window_days": WINDOW_DAYS,
        "half_life_days": HALF_LIFE_DAYS,
        "k": round(profiles.k["bikes"], 1),  # v1 readers expect one number
        "k_by_field": {f: round(profiles.k[f], 1) for f in FIELDS},
        # Per-station K (bikes) is in each station's "k"; this is the share of its own τ² (null: none).
        "station_k_weight": profiles.station_k_weight,
        "probability_smoothing": [1, 2, 1],
        "calibration": _calibration_meta(profiles),
        "nowcast": profiles.nowcast,
        "profiles": {dt: {"days_used": round(profiles[dt].days_used, 1)} for dt in DAY_TYPES},
        "holidays": upcoming_holidays(generated_at.astimezone(TZ).date()),
        # Weekdays to read from another profile (Christmas week, bridge days -> "sat"); see daytypes.
        "special_days": upcoming_special_days(generated_at.astimezone(TZ).date()),
        "stations": [_station_meta(s, profiles) for s in stations],
    }


def _station_meta(station: dict, profiles: ProfileSet) -> dict:
    """The snapshot's station, plus its own days_used, a low-confidence flag (new or long-absent) and
    its bikes K per group when K is estimated per station."""
    used = profiles.station_days_used.get(station["id"], 0.0)
    low = profiles.days_used <= 0 or used < LOW_CONFIDENCE_SHARE * profiles.days_used
    out = {**station, "days_used": round(used, 1), "low_confidence": low}
    ks = profiles.station_k.get(station["id"])
    if ks:
        out["k"] = {group: round(by_field["bikes"], 1) for group, by_field in ks.items()}
    return out


def has_any_value(docs: Iterable[dict]) -> bool:
    return any(
        v is not None
        for doc in docs
        for st in doc["stations"].values()
        for arr in st.values()
        for v in arr
    )
