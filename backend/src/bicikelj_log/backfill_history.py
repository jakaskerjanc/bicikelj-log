"""One-off: publish history files for days already recorded.

Run: python -m bicikelj_log.backfill_history [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--overwrite] [--dry-run]

Covers every recorded day up to yesterday (local time) and skips days already published, so it is safe
to re-run. Same settings as the daily job (see README).
"""
import argparse
import sys
from datetime import date, datetime, timedelta, timezone

from .config import Config
from .history import publish_days, publish_index
from .storage import BlobStore, PublicStore
from .typical import TZ


def days_to_build(
    raw_days: list[date], published: list[date], *, today: date,
    start: date | None = None, end: date | None = None, overwrite: bool = False,
) -> list[date]:
    """Local days to build, oldest first. A raw UTC file D holds parts of local days D and D+1."""
    local = {d + timedelta(days=i) for d in raw_days for i in (0, 1)}
    skip = set() if overwrite else set(published)
    return sorted(
        d for d in local - skip
        if d < today and (start is None or d >= start) and (end is None or d <= end)
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Publish history files for days already recorded.")
    parser.add_argument("--from", dest="start", type=date.fromisoformat, help="first local day")
    parser.add_argument("--to", dest="end", type=date.fromisoformat, help="last local day")
    parser.add_argument("--overwrite", action="store_true", help="rebuild days already published")
    parser.add_argument("--dry-run", action="store_true", help="only list the days that would be built")
    args = parser.parse_args(argv)

    config = Config.from_env()
    raw = BlobStore.from_config(config, create=False)
    public = PublicStore.from_config(config)
    days = days_to_build(
        raw.status_days(), public.history_days(), today=datetime.now(timezone.utc).astimezone(TZ).date(),
        start=args.start, end=args.end, overwrite=args.overwrite,
    )
    print(f"{len(days)} day(s) to build" + (f": {days[0]} .. {days[-1]}" if days else ""))
    if args.dry_run:
        return 0
    done = 0

    def report(day: date, had_data: bool) -> None:
        nonlocal done
        done += 1
        print(f"[{done}/{len(days)}] {day} {'published' if had_data else 'no data, skipped'}", flush=True)

    try:
        publish_days(raw, public, days, report)
    finally:
        publish_index(public)  # also after a partial run, for the days that made it
    return 0


if __name__ == "__main__":
    sys.exit(main())
