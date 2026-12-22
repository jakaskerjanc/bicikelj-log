from datetime import datetime

import pytest

from bicikelj_log import analytics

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
