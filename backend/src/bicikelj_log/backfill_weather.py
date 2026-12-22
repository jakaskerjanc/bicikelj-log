"""One-off: fetch past weather from ARSO, one request per month.

Run: python -m bicikelj_log.backfill_weather [--from YYYY-MM-DD] [--to YYYY-MM-DD]

Defaults to 2026-09-11 up to yesterday. Saved values are only ever replaced by new ones, never by
nulls, so it is safe to re-run. It touches only the public account. Same settings as the daily job.
"""
import argparse
import sys
from datetime import date, datetime, timedelta, timezone

import httpx

from .config import Config
from .storage import PublicStore
from .typical import TZ
from .weather import FIRST_DAY, update_weather


def month_ranges(start: date, end: date) -> list[tuple[date, date]]:
    """[start, end] cut at month boundaries."""
    ranges = []
    while start <= end:
        next_month = (start.replace(day=1) + timedelta(days=32)).replace(day=1)
        ranges.append((start, min(end, next_month - timedelta(days=1))))
        start = next_month
    return ranges


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Fetch past weather from ARSO.")
    parser.add_argument("--from", dest="start", type=date.fromisoformat, default=FIRST_DAY, help="first local day")
    parser.add_argument("--to", dest="end", type=date.fromisoformat, help="last local day")
    args = parser.parse_args(argv)
    end = args.end or datetime.now(timezone.utc).astimezone(TZ).date() - timedelta(days=1)

    public = PublicStore.from_config(Config.from_env())
    failed = False
    with httpx.Client() as client:
        for first, last in month_ranges(args.start, end):
            try:
                days = update_weather(public, client, first, last)
                print(f"{first:%Y-%m}: {days} day(s)", flush=True)
            except Exception as e:  # noqa: BLE001 - try the other months, report through the exit code
                print(f"{first:%Y-%m}: failed: {e}", file=sys.stderr, flush=True)
                failed = True
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
