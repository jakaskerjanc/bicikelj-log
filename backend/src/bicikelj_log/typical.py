"""Typical-availability math. Pure functions, no I/O.

raw JSONL lines -> SlotAccumulator -> daily slot values -> build_profiles()
-> profile_document() / meta_document().
"""
import json
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from typing import NamedTuple
from zoneinfo import ZoneInfo

from .daytypes import DAY_TYPES, WEEKDAY_TYPES, DayType, day_type, upcoming_holidays

TZ = ZoneInfo("Europe/Ljubljana")
WINDOW_DAYS = 56
HALF_LIFE_DAYS = 14
# K in the spec: pseudo-days of evidence the weekday/weekend prior is worth. Estimated from the data
# each night (empirical Bayes, see empirical_k); K_FALLBACK is used when there is too little data.
K_FALLBACK = 8.0
K_MIN, K_MAX = 2.0, 1000.0
SLOT_MINUTES = 15
SLOTS_PER_DAY = 24 * 60 // SLOT_MINUTES
FIELDS = ("bikes", "docks", "p_empty", "p_full")
_DECIMALS = {"bikes": 1, "docks": 1, "p_empty": 2, "p_full": 2}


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
    smooth_probabilities: bool = True  # [1, 2, 1] over neighbouring slots


PRODUCTION = Recipe()
# The recipe published until 2026-12 (spec 2026-09-23), kept for the backtest and the golden test.
LEGACY = Recipe(half_life_days=21, k=2.0, smooth_probabilities=False)


def local_slot(ts: int) -> tuple[date, int]:
    t = datetime.fromtimestamp(ts, TZ)
    return t.date(), (t.hour * 60 + t.minute) // SLOT_MINUTES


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
                r = json.loads(line)
                station_id, ts = str(r["station_id"]), int(r["ts"])
                bikes, docks = float(r["bikes"]), float(r["docks"])
                usable = bool(r["is_installed"]) and bool(r["is_renting"])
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


def empirical_k(samples: Mapping[tuple[str, int, str], list[SlotValues]]) -> dict[str, float] | None:
    """Empirical-Bayes K = σ² / τ² per field over the Mon–Fri day types (review §3.1, eb_K()).

    samples[(station, slot, weekday type)] = that cell's daily values in the window (unweighted).
    σ² is the mean within-type day-to-day variance; τ² is the variance of the type means across the
    five weekdays, minus the part of it that is just σ² / n̄ noise. None when there is too little data.
    """
    ks: dict[str, float] = {}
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
        tau2 = max(sum(between) / len(between) - sigma2 / (count_sum / count_n), 1e-9)
        ks[field] = min(K_MAX, max(K_MIN, sigma2 / tau2))
    return ks


@dataclass
class Profile:
    days_used: float
    # station_id -> field -> SLOTS_PER_DAY values (None = no data)
    stations: dict[str, dict[str, list[float | None]]]


class ProfileSet(dict[str, Profile]):
    """One build's profiles by day type, plus what the build estimated along the way."""

    def __init__(self, profiles: Mapping[str, Profile], *, k: Mapping[str, float]) -> None:
        super().__init__(profiles)
        self.k = dict(k)  # shrinkage K per field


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


def build_profiles(daily: DailySlots, build_date: date, recipe: Recipe = PRODUCTION) -> ProfileSet:
    """Steps 2-3: recency-weighted, shrunk estimate per (station, day type, slot)."""
    window = {d: (day_type(d), weight(d, build_date, recipe.half_life_days))
              for d in window_days(build_date, recipe.window_days)}
    by_type: dict[tuple[str, str, int], _WeightedSum] = {}
    by_group: dict[tuple[str, str, int], _WeightedSum] = {}
    weekday_samples: dict[tuple[str, int, str], list[SlotValues]] = {}
    days_seen: set[date] = set()  # days with data; see days_used below
    stations: set[str] = set()
    for (sid, day, slot), v in daily.items():
        info = window.get(day)
        if info is None:
            continue
        dt, w = info
        by_type.setdefault((sid, dt, slot), _WeightedSum()).add(w, v)
        by_group.setdefault((sid, _prior_group(dt), slot), _WeightedSum()).add(w, v)
        if recipe.k is None and dt in WEEKDAY_TYPES:
            weekday_samples.setdefault((sid, slot, dt), []).append(v)
        days_seen.add(day)
        stations.add(sid)
    if recipe.k is not None:
        k = dict.fromkeys(FIELDS, recipe.k)
    else:
        k = empirical_k(weekday_samples) or dict.fromkeys(FIELDS, K_FALLBACK)

    # Σ w over the window's days of each type that have data (spec: days_used).
    # A day with no usable poll at all (logger outage) adds no evidence, so it
    # doesn't count; this is what makes days_used grow ~1/week after deploy.
    days_used = {dt: 0.0 for dt in DAY_TYPES}
    for day in days_seen:
        dt, w = window[day]
        days_used[dt] += w

    profiles = ProfileSet({dt: Profile(days_used=days_used[dt], stations={}) for dt in DAY_TYPES}, k=k)
    empty = _WeightedSum()
    for sid in stations:
        for dt in DAY_TYPES:  # "holiday" is last, so its prior ("sun") is already final
            out = {f: [None] * SLOTS_PER_DAY for f in FIELDS}
            for slot in range(SLOTS_PER_DAY):
                own_sum = by_type.get((sid, dt, slot), empty)
                own_mean = own_sum.mean()
                group_mean = by_group.get((sid, _prior_group(dt), slot), empty).mean()
                for f in FIELDS:
                    if dt == DayType.HOLIDAY:
                        prior = profiles[DayType.SUN].stations[sid][f][slot]
                    else:
                        prior = getattr(group_mean, f, None)
                    out[f][slot] = shrink(own_sum.total_weight, getattr(own_mean, f, None), prior, k[f])
            profiles[dt].stations[sid] = out
    if recipe.smooth_probabilities:  # after shrinking: the holiday prior is Sunday's unsmoothed values
        for profile in profiles.values():
            for out in profile.stations.values():
                out["p_empty"] = smooth_121(out["p_empty"])
                out["p_full"] = smooth_121(out["p_full"])
    return profiles


def _round(field: str, values: list[float | None]) -> list[float | None]:
    d = _DECIMALS[field]
    return [None if v is None else round(v, d) for v in values]


def profile_document(name: str, profile: Profile, station_ids: Iterable[str]) -> dict:
    nulls = {f: [None] * SLOTS_PER_DAY for f in FIELDS}
    stations = {}
    for sid in station_ids:
        values = profile.stations.get(sid, nulls)
        stations[sid] = {f: _round(f, values[f]) for f in FIELDS}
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
        "probability_smoothing": [1, 2, 1],
        "profiles": {dt: {"days_used": round(profiles[dt].days_used, 1)} for dt in DAY_TYPES},
        "holidays": upcoming_holidays(generated_at.astimezone(TZ).date()),
        "stations": stations,
    }


def has_any_value(docs: Iterable[dict]) -> bool:
    return any(
        v is not None
        for doc in docs
        for st in doc["stations"].values()
        for arr in st.values()
        for v in arr
    )
