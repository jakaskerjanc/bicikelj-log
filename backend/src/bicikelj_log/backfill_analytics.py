"""One-off: (re)build the monthly analytics summaries from the published history files.

Run: python -m bicikelj_log.backfill_analytics [--from YYYY-MM] [--to YYYY-MM] [--dry-run]

Always overwrites, so it is safe to re-run and is how a changed definition is applied. It touches only
the public account. Same settings as the daily job (see README).
"""
import argparse
import re
import sys
from datetime import date

from .analytics import publish_analytics_index, publish_month
from .config import Config
from .storage import PublicStore


def months_to_build(history_days: list[date], start: str | None = None, end: str | None = None) -> list[str]:
    """Months (YYYY-MM) with history files, within [start, end], ascending."""
    months = sorted({d.isoformat()[:7] for d in history_days})
    return [m for m in months if (start is None or m >= start) and (end is None or m <= end)]


def _month(value: str) -> str:
    if not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", value):
        raise argparse.ArgumentTypeError(f"not a YYYY-MM month: {value!r}")
    return value


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Rebuild the monthly analytics summaries.")
    parser.add_argument("--from", dest="start", type=_month, help="first month, YYYY-MM")
    parser.add_argument("--to", dest="end", type=_month, help="last month, YYYY-MM")
    parser.add_argument("--dry-run", action="store_true", help="only list the months that would be built")
    args = parser.parse_args(argv)

    public = PublicStore.from_config(Config.from_env())
    months = months_to_build(public.history_days(), args.start, args.end)
    print(f"{len(months)} month(s) to build" + (f": {months[0]} .. {months[-1]}" if months else ""))
    if args.dry_run:
        return 0
    built = 0
    try:
        for i, month in enumerate(months, 1):
            days = publish_month(public, month)
            built += days > 0
            print(f"[{i}/{len(months)}] {month}: {days} day(s)", flush=True)
    finally:
        if built:
            publish_analytics_index(public)  # also after a partial run, for the months that made it
    return 0


if __name__ == "__main__":
    sys.exit(main())
