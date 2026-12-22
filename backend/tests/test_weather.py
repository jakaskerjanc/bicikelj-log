import json
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import httpx
import pytest

from bicikelj_log import backfill_weather as backfill
from bicikelj_log import weather
from bicikelj_log.typical import TZ
from tests.conftest import FakePublic, ts

FIXTURE = (Path(__file__).parent / "fixtures" / "arso_halfhourly.xml").read_text()
CET = timezone(timedelta(hours=1))


def arso_doc(rows):
    """The envelope of a real response around {CET label: (temp | None, rain | None)}."""
    def row(label, values):
        minutes = int((datetime.fromisoformat(label) - datetime(1800, 1, 1)).total_seconds() // 60)
        body = ", ".join(f'{name}:"{v}"' for name, v in zip(("p0", "p1"), values) if v is not None)
        return f"_{minutes}:{{{body}}}"
    head = FIXTURE[:FIXTURE.index("points:")]
    return head + "points:{_1828:{" + ", ".join(row(*item) for item in rows.items()) + "}}})]]></pujs>"


def full(start, end, rain="0", temp="5"):
    """Every 10-minute label of the local days start..end (rain on the half hours)."""
    t = datetime(start.year, start.month, start.day, tzinfo=TZ).astimezone(timezone.utc)
    stop = datetime.combine(end + timedelta(days=1), datetime.min.time(), TZ).astimezone(timezone.utc)
    rows = {}
    while t < stop:
        t += timedelta(minutes=10)
        label = t.astimezone(CET).strftime("%Y-%m-%d %H:%M")
        rows[label] = (temp, rain if t.minute % 30 == 0 else None)
    return arso_doc(rows)


def client(handler):
    return httpx.Client(transport=httpx.MockTransport(handler))


def serving(text, requests=None):
    def handler(request):
        if requests is not None:
            requests.append(dict(request.url.params))
        return httpx.Response(200, text=text)
    return client(handler)


def test_parse_the_recorded_excerpt():
    rain, temp = weather.parse_arso(FIXTURE)
    seven = ts("2026-12-18T07:00:00+01:00")
    assert (rain[seven], temp[seven], len(rain), len(temp)) == (0.1, 8.3, 2, 6)

def test_an_hour_ends_with_its_label():
    [day] = weather.hourly_days(*weather.parse_arso(FIXTURE), date(2026, 12, 18), date(2026, 12, 18))
    assert (day["rain"][6], day["temp"][6]) == (0.1, 8.5)
    assert day["rain"][7] is None and day["temp"][5] is None

def test_labels_stay_cet_in_summer_time():
    doc = arso_doc({"2026-10-01 06:30": (None, "1"), "2026-10-01 07:00": (None, "2")})
    [day] = weather.hourly_days(*weather.parse_arso(doc), date(2026, 10, 1), date(2026, 10, 1))
    assert day["rain"][7] == 3.0 and day["rain"][6] is None

def test_half_an_hour_of_rain_missing_makes_the_hour_unknown():
    doc = arso_doc({"2026-12-18 06:30": (None, "1"), "2026-12-18 07:00": (None, "/")})
    assert weather.hourly_days(*weather.parse_arso(doc), date(2026, 12, 18), date(2026, 12, 18)) == []

@pytest.mark.parametrize("text", [
    "", "<html>maintenance</html>",
    FIXTURE.replace("_1828", "_999"),              # another station
    FIXTURE.replace('pid:"26"', 'pid:"27"'),        # another variable
])
def test_parse_rejects_other_shapes(text):
    with pytest.raises(ValueError):
        weather.parse_arso(text)

def test_merge_never_replaces_a_value_with_null():
    old = [{"date": "2026-11-30", "rain": [1.0] * 24, "temp": [None] * 24}]
    new = [{"date": "2026-11-30", "rain": [None] * 23 + [2.0], "temp": [5.0] * 24},
           {"date": "2026-12-01", "rain": [0.0] * 24, "temp": [4.0] * 24}]
    merged = weather.merge_days(old, new)
    assert merged[0] == {"date": "2026-11-30", "rain": [1.0] * 23 + [2.0], "temp": [5.0] * 24}
    assert merged[1] == new[1]

def test_daytime_is_unknown_with_an_hour_of_rain_missing():
    day = {"date": "2026-12-18", "rain": [0.5] * 24, "temp": [4.0] * 24}
    assert weather.daytime(day) == {"date": "2026-12-18", "rain": 8.0, "temp": 4.0}
    day["rain"][6] = None
    day["temp"][6] = day["temp"][7] = None
    assert weather.daytime(day) == {"date": "2026-12-18", "rain": None, "temp": 4.0}
    day["temp"][8] = None
    assert weather.daytime(day)["temp"] is None


@pytest.mark.parametrize("day, hour2", [(date(2026, 10, 25), 4.0), (date(2027, 3, 28), None)])
def test_clock_change_days(day, hour2):
    [out] = weather.hourly_days(*weather.parse_arso(full(day, day, rain="1")), day, day)
    assert (out["rain"][2], out["rain"][3]) == (hour2, 2.0)


def test_implausible_values_are_missing():
    rain, temp = weather.parse_arso(arso_doc({"2026-12-18 07:00": ("51", "-1"), "2026-12-18 06:30": ("-40", "200")}))
    assert (list(rain.values()), list(temp.values())) == ([200.0], [-40.0])


NOW = datetime(2026, 12, 2, 1, 30, tzinfo=timezone.utc)


def published():
    """A store that already holds November up to the 29th."""
    public = FakePublic()
    public.docs["weather/2026-11"] = {"month": "2026-11", "days": [
        {"date": "2026-11-29", "rain": [0.0] * 24, "temp": [3.0] * 24}]}
    return public


def test_nightly_completes_both_months_of_a_window(capsys):
    public, requests = published(), []
    response = serving(full(date(2026, 11, 30), date(2026, 12, 1)), requests)
    assert weather.publish_recent_weather(public, now=NOW, client=response) is True
    [q] = requests
    assert (q["d1"], q["d2"], q["id"], q["vars"]) == ("2026-10-27", "2026-12-02", "1828", "2,26")
    assert [d["date"] for d in public.docs["weather/2026-11"]["days"]] == ["2026-11-29", "2026-11-30"]
    assert [d["date"] for d in public.docs["weather/2026-12"]["days"]] == ["2026-12-01"]
    assert public.order[-1] == "weather/daily"
    assert [d["date"] for d in public.docs["weather/daily"]["days"]] == ["2026-11-29", "2026-11-30", "2026-12-01"]
    line = json.loads(capsys.readouterr().out)
    assert (line["ok"], line["weather_days"], line["weather_through"]) == (True, 2, "2026-12-01")


def timeout(request):
    raise httpx.ReadTimeout("slow", request=request)


@pytest.mark.parametrize("handler, calls", [
    (lambda request: httpx.Response(500), 2),
    (timeout, 2),
    (lambda request: httpx.Response(200, text="<html>maintenance</html>"), 1),
    (lambda request: httpx.Response(200, text=arso_doc({"2026-12-01 07:00": (None, None)})), 1),
])
def test_a_failed_fetch_changes_nothing(handler, calls, capsys):
    public, seen = published(), []
    before = dict(public.docs)
    failing = client(lambda request: seen.append(request) or handler(request))
    assert weather.publish_recent_weather(public, now=NOW, client=failing) is False
    assert (public.docs, public.order, len(seen)) == (before, [], calls)
    assert json.loads(capsys.readouterr().out)["ok"] is False


def test_an_unreadable_saved_month_blocks_every_write(capsys):
    class Broken(FakePublic):
        def read_json(self, name):
            if name == "weather/2026-12":
                raise OSError("boom")
            return super().read_json(name)

    public = Broken()
    response = serving(full(date(2026, 11, 30), date(2026, 12, 1)))
    assert weather.publish_recent_weather(public, now=NOW, client=response) is False
    assert public.order == []


def test_running_twice_gives_identical_documents(capsys):
    public = published()
    response = full(date(2026, 11, 30), date(2026, 12, 1))
    weather.publish_recent_weather(public, now=NOW, client=serving(response))
    first = dict(public.docs)
    weather.publish_recent_weather(public, now=NOW, client=serving(response))
    assert public.docs == first


def backfill_run(monkeypatch, argv, handler):
    public = FakePublic()
    monkeypatch.setattr(backfill.Config, "from_env", classmethod(lambda cls: None))
    monkeypatch.setattr(backfill.PublicStore, "from_config", classmethod(lambda cls, config: public))
    real = httpx.Client
    monkeypatch.setattr(backfill.httpx, "Client", lambda **kw: real(transport=httpx.MockTransport(handler), **kw))
    return public, backfill.main(argv)


def month_response(seen):
    def handler(request):
        q = dict(request.url.params)
        seen.append(q)
        day = date.fromisoformat(q["d1"]) + timedelta(days=1)
        return httpx.Response(200, text=full(day, day))
    return handler


def test_backfill_sends_one_request_per_month(monkeypatch, capsys):
    seen = []
    public, code = backfill_run(monkeypatch, ["--from", "2026-09-11", "--to", "2026-12-20"], month_response(seen))
    assert code == 0 and [q["d1"] for q in seen] == ["2026-09-10", "2026-09-30", "2026-10-31", "2026-11-30"]
    assert public.published_months("weather/") == ["2026-09", "2026-10", "2026-11", "2026-12"]


def test_backfill_touches_only_the_months_of_its_range(monkeypatch, capsys):
    public, code = backfill_run(monkeypatch, ["--from", "2026-11-29", "--to", "2026-12-02"], month_response([]))
    assert code == 0
    assert set(public.docs) == {"weather/2026-11", "weather/2026-12", "weather/daily"}


def test_backfill_reports_a_failed_month_after_trying_the_rest(monkeypatch, capsys):
    good = month_response([])

    def handler(request):
        return httpx.Response(500) if request.url.params["d1"] == "2026-09-30" else good(request)

    public, code = backfill_run(monkeypatch, ["--from", "2026-09-11", "--to", "2026-11-20"], handler)
    assert code == 1
    assert set(public.docs) == {"weather/2026-09", "weather/2026-11", "weather/daily"}
