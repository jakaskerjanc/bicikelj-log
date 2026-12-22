"""Recorded history: one public file per local day with every station's counts at every poll.

v1/history/YYYY-MM-DD.json  {"date", "ts": [epoch s, ...], "stations": {id: {"bikes": [...], "docks": [...]}}}
v1/history/index.json       {"days": ["YYYY-MM-DD", ...]}

The arrays run parallel to "ts". null = nothing usable recorded for that station at that poll.
"""
import time
from collections.abc import Callable, Iterable
from datetime import date, datetime, timedelta, timezone

from .log import log
from .storage import HISTORY_PREFIX, BlobStore, PublicStore
from .typical import TZ, local_slot, parse_status_line


def day_document(day: date, files: Iterable[bytes]) -> dict | None:
    """The document for one local day, from the raw UTC-day files that cover it; None without any poll."""
    polls: dict[int, dict[str, tuple[int, int]]] = {}
    for data in files:
        for line in data.splitlines():
            if not line.strip():
                continue
            try:
                station_id, ts, bikes, docks, usable = parse_status_line(line)
                if local_slot(ts)[0] != day:
                    continue
                reading = (int(bikes), int(docks))
            except (ValueError, KeyError, TypeError, OverflowError, OSError):
                continue  # the typical build counts and logs bad lines
            stations = polls.setdefault(ts, {})
            # 0 bikes and 0 docks while renting is a dead sensor, as in the typical build.
            if usable and reading != (0, 0):
                stations[station_id] = reading
    ids = sorted({sid for stations in polls.values() for sid in stations})
    if not ids:
        return None
    times = sorted(polls)
    return {
        "date": day.isoformat(),
        "ts": times,
        "stations": {
            sid: {
                field: [r[i] if (r := polls[t].get(sid)) else None for t in times]
                for i, field in enumerate(("bikes", "docks"))
            }
            for sid in ids
        },
    }


def publish_days(
    raw: BlobStore, public: PublicStore, days: list[date], on_day: Callable[[date, bool], None] | None = None,
) -> list[date]:
    """Publish the history files for these local days (oldest first) and return those that had data."""
    cache: dict[date, bytes | None] = {}
    published = []
    for day in days:
        # A Ljubljana day starts on the previous UTC day.
        utc_days = (day - timedelta(days=1), day)
        # Consecutive days share a file, so keep what the last one read (~5 MB each).
        cache = {d: cache[d] if d in cache else raw.read_status(d) for d in utc_days}
        doc = day_document(day, [data for data in cache.values() if data is not None])
        if doc is not None:
            public.publish_json(f"{HISTORY_PREFIX}{day.isoformat()}", doc)
            published.append(day)
        if on_day:
            on_day(day, doc is not None)
    return published


def publish_index(public: PublicStore) -> None:
    """Rebuilt from what is actually published, so it never lists a missing file."""
    public.publish_json(f"{HISTORY_PREFIX}index", {"days": [d.isoformat() for d in public.history_days()]})


def publish_yesterday(raw: BlobStore, public: PublicStore, *, now: datetime) -> int:
    start = time.monotonic()
    day = now.astimezone(TZ).date() - timedelta(days=1)
    error = None
    try:
        if not publish_days(raw, public, [day]):
            raise ValueError("no data for the day; nothing published")
        publish_index(public)
    except Exception as e:  # noqa: BLE001 - top-level guard, reported through the exit code
        error = str(e)
    log(ts=now.astimezone(timezone.utc).isoformat(), ok=error is None, history_day=day.isoformat(),
        duration_ms=round((time.monotonic() - start) * 1000), error=error)
    return 0 if error is None else 1
