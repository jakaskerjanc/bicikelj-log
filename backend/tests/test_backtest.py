from datetime import date, datetime, timedelta, timezone

import pytest

from bicikelj_log import backtest as bt
from bicikelj_log.typical import TZ, SlotKey
from tests.conftest import status_line

START = date(2026, 11, 1)  # UTC day files 2026-11-01 .. 2026-12-05


def write_raw(root, days=35, bikes=lambda sid, day, slot: 5, dead=()):
    """One poll per 15 minutes for stations 1 and 2; `dead` = (station, local day) pairs reporting 0/0."""
    for i in range(days):
        day = START + timedelta(days=i)
        lines = []
        for q in range(96):
            ts = int(datetime(day.year, day.month, day.day, tzinfo=timezone.utc).timestamp()) + q * 900
            local = datetime.fromtimestamp(ts, TZ).date()
            for sid in ("1", "2"):
                if (sid, local) in dead:
                    lines.append(status_line(ts, sid=sid, bikes=0, docks=0))
                else:
                    b = bikes(sid, local, q)
                    lines.append(status_line(ts, sid=sid, bikes=b, docks=20 - b))
        path = root / "status" / f"{day:%Y/%m/%d}.jsonl"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("\n".join(lines) + "\n")


def test_load_keeps_dead_polls_only_for_legacy(tmp_path):
    write_raw(tmp_path, days=3, dead={("1", date(2026, 11, 2))})
    data = bt.load(tmp_path)
    key = SlotKey("1", date(2026, 11, 2), 40)
    assert key not in data.daily
    assert data.legacy[key].p_empty == 1.0 and data.legacy[key].p_full == 1.0
    assert data.days[0] == date(2026, 11, 1)


def test_load_needs_files(tmp_path):
    with pytest.raises(SystemExit):
        bt.load(tmp_path)


def test_test_days_skip_holidays_and_end_before_the_partial_last_day(tmp_path):
    data = bt.Data({}, {}, [date(2026, 12, 20), date(2026, 12, 28)])
    assert bt.test_days(data, 4) == [date(2026, 12, 24), date(2026, 12, 27)]  # 25, 26 Dec are holidays
    assert bt.test_days(data, 2, end_offset=7) == [date(2026, 12, 19), date(2026, 12, 20)]
    assert bt.test_days(data, 1, until=date(2026, 12, 2)) == [date(2026, 12, 1)]


def test_a_perfectly_regular_station_is_predicted_exactly_by_every_method(tmp_path):
    write_raw(tmp_path, bikes=lambda sid, day, slot: 3 if sid == "1" else 12)
    data = bt.load(tmp_path)
    rows, bands = bt.score_day(data, date(2026, 12, 3))
    assert {r["method"] for r in rows} == {
        "legacy", "production", "production, uncalibrated", "production, one K",
        "baseline: weekday/weekend pooled (K=inf)",
        "baseline: all-days mean, no decay", "baseline: same weekday last week"}
    for r in rows:
        assert r["bikes_MAE"] == pytest.approx(0, abs=1e-9), r["method"]
        assert r["cells"] == 2 * 96
    assert len(bands["p_empty"]) == 2 * 96


def test_scoring_is_leave_future_out(tmp_path):
    # From 2 Dec station 1 jumps to 15 bikes: a method that saw the test day would score 0 there.
    write_raw(tmp_path, bikes=lambda sid, day, slot: 15 if day >= date(2026, 12, 2) and sid == "1" else 3)
    rows, _ = bt.score_day(bt.load(tmp_path), date(2026, 12, 2))
    by = {r["method"]: r for r in rows}
    assert by["legacy"]["bikes_MAE"] == pytest.approx(6.0)  # (15 - 3) / 2 stations
    assert by["baseline: same weekday last week"]["bikes_MAE"] == pytest.approx(6.0)


def test_summarise_relative_to_legacy():
    rows = []
    for day, base, new in (("d1", 4.0, 3.0), ("d2", 4.0, 5.0)):
        for m, v in (("legacy", base), ("production", new)):
            rows.append({"method": m, "day": day, **dict.fromkeys(bt.METRICS, v)})
    s = {r["method"]: r for r in bt.summarise(rows)}
    assert s["legacy"]["d_bikes_MAE_%"] == 0
    assert s["production"]["bikes_MAE"] == 4.0
    assert s["production"]["d_bikes_MAE_%"] == 0.0
    assert s["production"]["days_better_bikes_MAE"] == 1
    assert s["production"]["d_bikes_MAE_SE_%"] == pytest.approx(100 * (2 ** 0.5) / 2 ** 0.5 / 4.0)


def test_band_table():
    t = bt.band_table([(0.05, 0.0), (0.05, 1.0), (0.7, 1.0)])
    assert t == [("[0.0, 0.1)", 2, 0.05, 0.5), ("[0.6, 1.0)", 1, 0.7, 1.0)]


def test_main_end_to_end(tmp_path, capsys):
    write_raw(tmp_path)
    out_csv = tmp_path / "per_day.csv"
    assert bt.main(["--data", str(tmp_path), "--test-days", "2", "--csv", str(out_csv), "--jobs", "1"]) == 0
    report = capsys.readouterr().out
    # The last local day (6 Dec, from the last UTC file's final hour) is treated as partial.
    assert "Test days: 2026-12-04 .. 2026-12-05 (2 days" in report
    assert "production, uncalibrated" in report
    assert out_csv.read_text().startswith("method,day,day_type,special,cells,bikes_MAE")


def test_main_refuses_too_little_history(tmp_path, capsys):
    write_raw(tmp_path, days=10)
    assert bt.main(["--data", str(tmp_path), "--test-days", "2", "--jobs", "1"]) == 2
