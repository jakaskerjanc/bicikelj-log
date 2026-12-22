"""Past weather from ARSO's archive (station Ljubljana Bežigrad), saved beside the public data.

v1/weather/YYYY-MM.json  {"month", "source", "station", "days": [{"date", "rain": [24], "temp": [24]}]}
v1/weather/daily.json    {"source", "station", "days": [{"date", "rain", "temp"}]}  (06:00-22:00)

Hours are local. Rain is the mm that fell in the hour, temperature its mean; null = unknown.
Source: ARSO, https://meteo.arso.gov.si/ (reuse allowed with the credit "Vir: ARSO").

The endpoint is undocumented. Its body is XML around a JavaScript object, times are CET all year,
a rain value covers the 30 minutes up to its label, and it runs a day or so late.
"""
import re
import time
from datetime import date, datetime, timedelta, timezone

import httpx

from .log import log
from .storage import PublicStore
from .typical import TZ

WEATHER_PREFIX = "weather/"
WINDOW_DAYS = 35
FIRST_DAY = date(2026, 9, 11)

ARSO_URL = "https://meteo.arso.gov.si/webmet/archive/data.xml"
ARSO_STATION = "1828"
SOURCE = {"source": "ARSO", "station": "Ljubljana Bežigrad"}
TIMEOUT_S = 60
DAY_HOURS = slice(6, 22)
MIN_TEMP_HOURS = 14

_EPOCH = datetime(1800, 1, 1, tzinfo=timezone(timedelta(hours=1)))  # CET, the origin of the row keys
_ROW = re.compile(r"_(\d+):\{([^{}]*)\}")
_VALUE = re.compile(r'(p\d):"([^"]*)"')
# variable id -> accepted range
_RAIN, _TEMP = ("26", 0.0, 200.0), ("2", -40.0, 50.0)


def parse_arso(text: str) -> tuple[dict[int, float], dict[int, float]]:
    """Rain and temperature by the epoch second of their label; ValueError for any other shape."""
    start = text.find(f"points:{{_{ARSO_STATION}:")
    if start < 0:
        raise ValueError("unexpected ARSO response: no data for the station")
    names = {pid: name for name, pid in re.findall(r'(p\d):\{\s*pid:"(\d+)"', text[:start])}
    series = []
    rows = _ROW.findall(text, start)
    for pid, low, high in (_RAIN, _TEMP):
        if pid not in names:
            raise ValueError(f"unexpected ARSO response: variable {pid} missing")
        values = {}
        for minutes, body in rows:
            try:
                value = float(dict(_VALUE.findall(body))[names[pid]])
            except (KeyError, ValueError):
                continue
            if low <= value <= high:
                values[int((_EPOCH + timedelta(minutes=int(minutes))).timestamp())] = value
        series.append(values)
    return series[0], series[1]


def _hour_values(values: dict[int, float], step: int) -> dict[tuple[date, int], list[float]]:
    """Values by the local hour that contains the moment just before their label."""
    hours: dict[tuple[date, int], list[float]] = {}
    for label, value in values.items():
        t = datetime.fromtimestamp(label - step, TZ)
        hours.setdefault((t.date(), t.hour), []).append(value)
    return hours


def _expected_hours(day: date) -> list[int]:
    """How many real hours each local clock hour of the day has: 2 at autumn's change, 0 at spring's."""
    t = datetime(day.year, day.month, day.day, tzinfo=TZ).astimezone(timezone.utc)
    counts = [0] * 24
    while (local := t.astimezone(TZ)).date() == day:
        counts[local.hour] += 1
        t += timedelta(hours=1)
    return counts


def hourly_days(rain: dict[int, float], temp: dict[int, float], start: date, end: date) -> list[dict]:
    """Local days of hourly rain and temperature, leaving out days without any value."""
    rain_hours = _hour_values(rain, 1800)
    temp_hours = _hour_values(temp, 600)
    days = []
    for i in range((end - start).days + 1):
        day = start + timedelta(days=i)
        out = {"date": day.isoformat(), "rain": [None] * 24, "temp": [None] * 24}
        for hour, count in enumerate(_expected_hours(day)):
            if not count:
                continue
            r = rain_hours.get((day, hour), [])
            if len(r) == 2 * count:
                out["rain"][hour] = round(sum(r), 1)
            c = temp_hours.get((day, hour), [])
            if len(c) >= 6 * count - 2:
                out["temp"][hour] = round(sum(c) / len(c), 1)
        if any(v is not None for v in out["rain"] + out["temp"]):
            days.append(out)
    return days


def merge_days(old: list[dict], new: list[dict]) -> list[dict]:
    """Union by date and hour; a new value wins, a null never replaces a value."""
    days = {d["date"]: d for d in old}
    for day in new:
        saved = days.get(day["date"])
        days[day["date"]] = day if saved is None else {
            "date": day["date"],
            **{k: [o if n is None else n for o, n in zip(saved[k], day[k])] for k in ("rain", "temp")},
        }
    return [days[d] for d in sorted(days)]


def daytime(day: dict) -> dict:
    """06:00-22:00: rain total (all hours known) and mean temperature (at least 14 known)."""
    rain = day["rain"][DAY_HOURS]
    temp = [v for v in day["temp"][DAY_HOURS] if v is not None]
    return {
        "date": day["date"],
        "rain": None if None in rain else round(sum(rain), 1),
        "temp": round(sum(temp) / len(temp), 1) if len(temp) >= MIN_TEMP_HOURS else None,
    }


def fetch_arso(client: httpx.Client, start: date, end: date) -> str:
    """The raw response for the local days start..end; one retry."""
    params = {
        "lang": "en", "vars": "2,26", "group": "halfhourlyData0", "type": "halfhourly", "id": ARSO_STATION,
        # Labels are CET, and a day's last label is the next midnight.
        "d1": (start - timedelta(days=1)).isoformat(), "d2": (end + timedelta(days=1)).isoformat(),
    }
    for attempt in (1, 2):
        try:
            response = client.get(ARSO_URL, params=params, timeout=TIMEOUT_S)
            response.raise_for_status()
            return response.text
        except httpx.HTTPError:
            if attempt == 2:
                raise


def update_weather(public: PublicStore, client: httpx.Client, start: date, end: date) -> int:
    """Merge the days start..end into their months; returns how many days had data."""
    new = hourly_days(*parse_arso(fetch_arso(client, start, end)), start, end)
    if not new:
        raise ValueError("no weather in the response; nothing written")
    months: dict[str, list[dict]] = {}
    for day in new:
        months.setdefault(day["date"][:7], []).append(day)
    # Read and merge every month before writing the first, so an unreadable one blocks every write.
    merged = {
        month: merge_days((public.read_json(f"{WEATHER_PREFIX}{month}") or {"days": []})["days"], days)
        for month, days in months.items()
    }
    for month, days in merged.items():
        public.publish_json(f"{WEATHER_PREFIX}{month}", {"month": month, **SOURCE, "days": days})
    publish_daily(public)
    return len(new)


def publish_daily(public: PublicStore) -> None:
    """Rebuilt from the monthly files, so it never says more than they do."""
    days = [daytime(day)
            for month in public.published_months(WEATHER_PREFIX)
            for day in public.read_json(f"{WEATHER_PREFIX}{month}")["days"]]
    public.publish_json(f"{WEATHER_PREFIX}daily", {**SOURCE, "days": days})


def publish_recent_weather(public: PublicStore, *, now: datetime, client: httpx.Client | None = None) -> bool:
    """The nightly step: the last WINDOW_DAYS days. Logs one line and never raises."""
    start = time.monotonic()
    yesterday = now.astimezone(TZ).date() - timedelta(days=1)
    first = max(FIRST_DAY, yesterday - timedelta(days=WINDOW_DAYS - 1))
    days, through, error = 0, None, None
    try:
        if client is None:
            with httpx.Client() as own:
                days = update_weather(public, own, first, yesterday)
        else:
            days = update_weather(public, client, first, yesterday)
        daily = public.read_json(f"{WEATHER_PREFIX}daily")["days"]
        through = max((d["date"] for d in daily if d["rain"] is not None), default=None)
    except Exception as e:  # noqa: BLE001 - weather is optional; reported in the log only
        error = str(e) or type(e).__name__
    log(ts=now.astimezone(timezone.utc).isoformat(), ok=error is None, weather_days=days,
        weather_through=through, duration_ms=round((time.monotonic() - start) * 1000), error=error)
    return error is None
