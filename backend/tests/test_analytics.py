import json
from datetime import date, datetime, timezone

import pytest

from bicikelj_log import analytics
from bicikelj_log import backfill_analytics as backfill
from bicikelj_log.storage import BlobStore, PublicStore

def ts(iso): return int(datetime.fromisoformat(iso).timestamp())

def day_doc(bikes, *, docks=None, start="2026-09-21T08:00:00+02:00", gap=300, day="2026-09-21"):
    docks = docks or [None if b is None else 20 - b for b in bikes]
    t0 = ts(start)
    return {"date": day, "ts": [t0 + i * gap for i in range(len(bikes))],
            "stations": {"1": {"bikes": bikes, "docks": docks}}}

def times(n, gap=300): return [i * gap for i in range(n + 1)]

@pytest.mark.parametrize("steps, expected", [
    ([0, 8, 0], {1}),
    ([0, -8, 0], {1}),
    ([7], set()),
    ([1, 8], {1}),              # only the minimal window
    ([3, 3, 3], {0, 1, 2}),
    ([5, -1, 5], {0, 2}),       # the opposite step stays a customer's
    ([5, 5, 5], {0, 1, 2}),     # overlapping minimal windows
    ([4, None, 4], set()),      # never across a missing reading
    ([2, 2, 2, 2], set()),      # 8 bikes, but over 20 minutes
])
def test_restock_steps(steps, expected):
    assert analytics.restock_steps(steps, times(len(steps))) == expected

def test_restock_window_is_limited_in_time():
    assert analytics.restock_steps([3, 3, 3], times(3, gap=500)) == set()

def test_day_summary_counts_pickups_returns_and_restocking():
    s = analytics.day_summary(day_doc([5, 3, 4, 14]))
    one = s["stations"]["1"]
    assert (s["date"], s["day_type"], s["intervals"]) == ("2026-09-21", "mon", 3)
    assert (one["pickups"][8], one["returns"][8]) == (2, 1)
    assert (sum(one["pickups"]), sum(one["returns"])) == (2, 1)
    assert (one["added"], one["removed"], one["steps"]) == (10, 0, 3)
    assert s["minutes"][8] == 15 and sum(s["minutes"]) == 15

def test_long_gaps_and_nulls_give_no_step():
    s = analytics.day_summary(day_doc([5, 3], gap=601))
    assert (s["intervals"], s["stations"]["1"]["steps"], sum(s["stations"]["1"]["pickups"])) == (0, 0, 0)
    s = analytics.day_summary(day_doc([5, None, 3]))
    assert (s["intervals"], s["stations"]["1"]["steps"], sum(s["stations"]["1"]["pickups"])) == (2, 0, 0)

def test_an_interval_belongs_to_the_hour_it_starts_in():
    s = analytics.day_summary(day_doc([5, 4], start="2026-09-21T08:58:00+02:00"))
    assert s["stations"]["1"]["pickups"][8] == 1

def test_empty_and_full_count_usable_daytime_polls():
    s = analytics.day_summary(day_doc([0, 0, None, 20], start="2026-09-21T05:55:00+02:00"))
    one = s["stations"]["1"]
    assert (one["polls"], one["empty"], one["full"]) == (2, 1, 1)
    s = analytics.day_summary(day_doc([0, 0], start="2026-09-21T21:55:00+02:00"))
    assert s["stations"]["1"]["polls"] == 1

@pytest.mark.parametrize("day, start, polls, hour2, total", [
    ("2026-10-25", "2026-10-25T00:00:00+02:00", 300, 120, 1495),
    ("2027-03-28", "2027-03-28T00:00:00+01:00", 276, 0, 1375),
])
def test_dst_days(day, start, polls, hour2, total):
    s = analytics.day_summary(day_doc([5] * polls, start=start, day=day))
    assert (s["minutes"][2], sum(s["minutes"])) == (hour2, total)

def test_holiday_day_type():
    doc = day_doc([5, 5], start="2026-12-25T08:00:00+01:00", day="2026-12-25")
    assert analytics.day_summary(doc)["day_type"] == "holiday"
    doc = day_doc([5, 5], start="2026-12-28T08:00:00+01:00", day="2026-12-28")
    s = analytics.day_summary(doc)
    assert (s["day_type"], s["reduced"]) == ("mon", True)

def test_month_document_aligns_columns_and_marks_absent_stations():
    a, b = day_doc([5, 4]), day_doc([5, 4], day="2026-09-22", start="2026-09-22T08:00:00+02:00")
    b["stations"]["2"] = {"bikes": [1, 2], "docks": [9, 8]}
    doc = analytics.month_document("2026-09", [analytics.day_summary(d) for d in (b, a)])
    assert (doc["month"], doc["stations"]) == ("2026-09", ["1", "2"])
    assert [d["date"] for d in doc["days"]] == ["2026-09-21", "2026-09-22"]
    assert doc["days"][0]["pickups"][1] is None and doc["days"][0]["empty"] == [0, None]
    assert doc["days"][1]["returns"][1][8] == 1
    assert set(doc["days"][0]) == {"date", "day_type", "reduced", "intervals", "minutes", "pickups", "returns",
                                   "added", "removed", "steps", "polls", "empty", "full"}


NOW = datetime(2026, 9, 22, 1, 30, tzinfo=timezone.utc)


class FakePublic:
    def __init__(self, history=(), docs=()):
        docs = list(docs) or [day_doc([5, 4], day=d, start=f"{d}T08:00:00+02:00") for d in history]
        self.docs = {f"history/{d['date']}": d for d in docs}
        self.order = []

    def publish_json(self, name, doc):
        self.docs[name] = doc
        self.order.append(name)

    def read_json(self, name):
        return self.docs.get(name)

    def history_days(self):
        return sorted(date.fromisoformat(n.removeprefix("history/")) for n in self.docs if n.startswith("history/"))

    def published_months(self, prefix):
        return sorted(n.removeprefix(prefix) for n in self.docs if n.startswith(prefix) and n != f"{prefix}index")


def test_publish_month_uses_only_that_months_history():
    public = FakePublic(history=["2026-09-30", "2026-10-01", "2026-10-02"])
    assert analytics.publish_month(public, "2026-10") == 2
    assert [d["date"] for d in public.docs["analytics/2026-10"]["days"]] == ["2026-10-01", "2026-10-02"]

def test_publish_month_without_history_publishes_nothing():
    public = FakePublic(history=["2026-09-30"])
    assert analytics.publish_month(public, "2026-10") == 0
    assert public.order == []

def test_index_covers_all_published_months():
    public = FakePublic(history=["2026-09-29", "2026-09-30", "2026-10-01"])
    for m in ("2026-10", "2026-09"): analytics.publish_month(public, m)
    analytics.publish_analytics_index(public)
    index = public.docs["analytics/index"]
    assert (index["first"], index["last"], index["months"]) == ("2026-09-29", "2026-10-01", ["2026-09", "2026-10"])
    assert [d["date"] for d in index["days"]] == ["2026-09-29", "2026-09-30", "2026-10-01"]

def test_index_day_row_sums_daytime_pickups():
    # one pickup in the interval from 05:55, two in the one from 06:00
    public = FakePublic(docs=[day_doc([5, 4, 2], start="2026-09-21T05:55:00+02:00")])
    analytics.publish_month(public, "2026-09")
    analytics.publish_analytics_index(public)
    assert public.docs["analytics/index"]["days"] == [{
        "date": "2026-09-21", "day_type": "mon", "reduced": False, "minutes": 10, "daytime_pickups": 2}]

def test_current_month_is_the_month_of_yesterday_in_ljubljana(capsys):
    public = FakePublic(history=["2026-10-31", "2026-11-01"])
    now = datetime(2026, 10, 31, 23, 30, tzinfo=timezone.utc)  # 00:30 local on 1 Nov
    assert analytics.publish_current_month(public, now=now) == 0
    assert public.order == ["analytics/2026-10", "analytics/index"]
    line = json.loads(capsys.readouterr().out)
    assert (line["ok"], line["analytics_month"], line["analytics_days"]) == (True, "2026-10", 1)

def test_current_month_without_history_fails(capsys):
    assert analytics.publish_current_month(FakePublic(history=[]), now=NOW) == 1
    assert json.loads(capsys.readouterr().out)["ok"] is False


def test_months_to_build():
    days = [date(2026, 9, 30), date(2026, 10, 1), date(2026, 10, 2), date(2026, 12, 1)]
    assert backfill.months_to_build(days) == ["2026-09", "2026-10", "2026-12"]
    assert backfill.months_to_build(days, start="2026-10", end="2026-11") == ["2026-10"]


@pytest.mark.parametrize("argv", [["--from", "2026-13"], ["--to", "202610"], ["--from", "2026-10-01"]])
def test_backfill_rejects_a_malformed_month(argv):
    with pytest.raises(SystemExit) as e:
        backfill.main(argv)
    assert e.value.code == 2


def test_backfill_end_to_end_on_azurite(public_container, monkeypatch, capsys):
    public = PublicStore(public_container)
    for day in ("2026-09-30", "2026-10-01"):
        public.publish_json(f"history/{day}", day_doc([5, 4], day=day, start=f"{day}T08:00:00+02:00"))
    monkeypatch.setattr(backfill.Config, "from_env", classmethod(lambda cls: None))
    monkeypatch.setattr(backfill.PublicStore, "from_config", classmethod(lambda cls, config: public))
    monkeypatch.setattr(BlobStore, "from_config", classmethod(lambda *a, **kw: pytest.fail("needs no raw access")))

    assert backfill.main(["--dry-run"]) == 0
    assert public.published_months("analytics/") == [] and public.read_json("analytics/index") is None

    def published():
        return [public.read_json(f"analytics/{n}") for n in ("2026-09", "2026-10", "index")]

    assert backfill.main([]) == 0
    first = published()
    assert first[2]["months"] == ["2026-09", "2026-10"]
    assert backfill.main([]) == 0
    assert published() == first
