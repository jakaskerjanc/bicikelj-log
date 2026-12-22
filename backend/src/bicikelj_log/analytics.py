"""Analytics: small per-day, per-station summaries of the recorded history, one public file per month.

v1/analytics/YYYY-MM.json  {"month", "stations": [id, ...], "days": [{"date", "day_type", "reduced",
                           "intervals", "minutes": [24], then columns parallel to "stations"}]}
v1/analytics/index.json    {"first", "last", "months": [...], "days": [{"date", "day_type", "reduced",
                           "minutes", "daytime_pickups"}]}

Columns: pickups, returns ([24] per station), added, removed (restocked bikes), steps, polls, empty,
full (06:00-22:00 counts). null = the station is not in that day's history file. Input is one
history file (history.day_document); the definitions are in the analytics page spec.
"""
import time
from datetime import datetime, timedelta, timezone

from .daytypes import day_type, special_day
from .log import log
from .storage import ANALYTICS_PREFIX, HISTORY_PREFIX, PublicStore
from .typical import TZ

MAX_INTERVAL_S = 600
RESTOCK_MIN_BIKES = 8
RESTOCK_MAX_STEPS = 3
RESTOCK_WINDOW_S = 1000
DAYTIME = range(6, 22)

STATION_COLUMNS = ("pickups", "returns", "added", "removed", "steps", "polls", "empty", "full")


def restock_steps(steps: list[int | None], ts: list[int]) -> set[int]:
    """Indices of the steps that look like a van. steps[i] is the change between ts[i] and ts[i + 1]."""
    windows: list[range] = []
    marked: set[int] = set()
    for length in range(1, RESTOCK_MAX_STEPS + 1):
        for first in range(len(steps) - length + 1):
            window = range(first, first + length)
            if any(w.start >= window.start and w.stop <= window.stop for w in windows):
                continue  # only minimal windows count
            values = steps[window.start:window.stop]
            if None in values or ts[window.stop] - ts[window.start] > RESTOCK_WINDOW_S:
                continue
            total = sum(values)
            if abs(total) < RESTOCK_MIN_BIKES:
                continue
            windows.append(window)
            marked.update(i for i in window if steps[i] * total > 0)
    return marked


def day_summary(doc: dict) -> dict:
    """One day of history.day_document, condensed."""
    ts = doc["ts"]
    hours = [datetime.fromtimestamp(t, TZ).hour for t in ts]
    valid = [ts[i + 1] - ts[i] <= MAX_INTERVAL_S for i in range(len(ts) - 1)]
    seconds = [0] * 24
    for i, ok in enumerate(valid):
        if ok:
            seconds[hours[i]] += ts[i + 1] - ts[i]

    stations = {}
    for sid, readings in doc["stations"].items():
        bikes, docks = readings["bikes"], readings["docks"]
        steps = [
            bikes[i + 1] - bikes[i] if ok and bikes[i] is not None and bikes[i + 1] is not None else None
            for i, ok in enumerate(valid)
        ]
        restocked = restock_steps(steps, ts)
        pickups, returns = [0] * 24, [0] * 24
        added = removed = 0
        for i, step in enumerate(steps):
            if step is None:
                continue
            if i in restocked:
                added += max(step, 0)
                removed += max(-step, 0)
            elif step < 0:
                pickups[hours[i]] -= step
            else:
                returns[hours[i]] += step
        usable = [(b, d) for b, d, hour in zip(bikes, docks, hours) if b is not None and hour in DAYTIME]
        stations[sid] = {
            "pickups": pickups,
            "returns": returns,
            "added": added,
            "removed": removed,
            "steps": sum(step is not None for step in steps),
            "polls": len(usable),
            "empty": sum(b == 0 for b, _ in usable),
            "full": sum(d == 0 for _, d in usable),
        }

    day = datetime.fromisoformat(doc["date"]).date()
    return {
        "date": doc["date"],
        "day_type": str(day_type(day)),
        "reduced": special_day(day) is not None,
        "intervals": sum(valid),
        "minutes": [round(s / 60) for s in seconds],
        "stations": stations,
    }


def month_document(month: str, summaries: list[dict]) -> dict:
    """The monthly file: station columns run parallel to the union of the month's station ids."""
    ids = sorted({sid for s in summaries for sid in s["stations"]})
    days = []
    for summary in sorted(summaries, key=lambda s: s["date"]):
        day = {key: summary[key] for key in ("date", "day_type", "reduced", "intervals", "minutes")}
        for column in STATION_COLUMNS:
            day[column] = [summary["stations"].get(sid, {}).get(column) for sid in ids]
        days.append(day)
    return {"month": month, "stations": ids, "days": days}


def publish_month(public: PublicStore, month: str) -> int:
    """Rebuild one month from its published history files; returns the number of days written."""
    summaries = []
    for day in public.history_days():
        if not day.isoformat().startswith(month):
            continue
        doc = public.read_json(f"{HISTORY_PREFIX}{day.isoformat()}")  # one at a time, to stay small
        if doc is not None:
            summaries.append(day_summary(doc))
    if summaries:
        public.publish_json(f"{ANALYTICS_PREFIX}{month}", month_document(month, summaries))
    return len(summaries)


def publish_analytics_index(public: PublicStore) -> None:
    """Built from every published month, so it never lists a missing one."""
    months = public.published_months(ANALYTICS_PREFIX)
    rows = []
    for month in months:
        for day in public.read_json(f"{ANALYTICS_PREFIX}{month}")["days"]:
            rows.append({
                "date": day["date"],
                "day_type": day["day_type"],
                "reduced": day["reduced"],
                "minutes": sum(day["minutes"]),
                "daytime_pickups": sum(sum(hours[h] for h in DAYTIME) for hours in day["pickups"] if hours),
            })
    if not rows:
        raise ValueError("no published months; index not written")
    public.publish_json(f"{ANALYTICS_PREFIX}index", {
        "first": rows[0]["date"], "last": rows[-1]["date"], "months": months, "days": rows,
    })


def publish_current_month(public: PublicStore, *, now: datetime) -> int:
    """The nightly step: the month that contains yesterday, then the index."""
    start = time.monotonic()
    month = (now.astimezone(TZ).date() - timedelta(days=1)).isoformat()[:7]
    days = 0
    error = None
    try:
        days = publish_month(public, month)
        if not days:
            raise ValueError("no history for the month; nothing published")
        publish_analytics_index(public)
    except Exception as e:  # noqa: BLE001 - top-level guard, reported through the exit code
        error = str(e)
    log(ts=now.astimezone(timezone.utc).isoformat(), ok=error is None, analytics_month=month,
        analytics_days=days, duration_ms=round((time.monotonic() - start) * 1000), error=error)
    return 0 if error is None else 1
