from datetime import date

from bicikelj_log.daytypes import DAY_TYPES, day_type, upcoming_holidays


def test_regular_days_map_to_weekday_names():
    # 2026-09-21 is a Monday.
    assert [day_type(date(2026, 9, 21 + i)) for i in range(7)] == list(DAY_TYPES[:7])


def test_fixed_slovenian_holidays():
    assert day_type(date(2026, 12, 25)) == "holiday"  # Christmas, Friday
    assert day_type(date(2026, 6, 25)) == "holiday"   # Statehood Day, Thursday


def test_moving_holiday_easter_monday():
    assert day_type(date(2027, 3, 29)) == "holiday"


def test_holiday_on_weekend_is_holiday():
    assert day_type(date(2026, 10, 31)) == "holiday"  # Reformation Day, Saturday
    assert day_type(date(2026, 11, 1)) == "holiday"   # Remembrance Day, Sunday


def test_upcoming_holidays_lists_si_holidays_in_window():
    got = upcoming_holidays(date(2026, 9, 23))
    assert got[:3] == ["2026-10-31", "2026-11-01", "2026-12-25"]
    assert "2027-03-29" in got          # Easter Monday 2027
    assert got == sorted(got)
    assert all("2026-09-23" <= d < "2027-09-23" for d in got)


def test_upcoming_holidays_respects_days():
    assert upcoming_holidays(date(2026, 10, 31), days=2) == ["2026-10-31", "2026-11-01"]


# ---- special days (review §3.5) ---------------------------------------------

import pytest  # noqa: E402

from bicikelj_log.daytypes import (  # noqa: E402
    SpecialDay, published_day, special_day, upcoming_special_days,
)


@pytest.mark.parametrize("iso", ["2026-12-24", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"])
def test_christmas_week_weekdays_are_reduced(iso):
    assert special_day(date.fromisoformat(iso)) == SpecialDay.REDUCED
    assert published_day(date.fromisoformat(iso)) == "sat"


@pytest.mark.parametrize("iso", ["2026-12-25", "2026-12-26", "2027-01-01", "2027-01-02"])
def test_public_holidays_stay_holidays(iso):
    d = date.fromisoformat(iso)
    assert special_day(d) is None
    assert day_type(d) == "holiday"
    assert published_day(d) == "holiday"


def test_weekends_and_normal_days_are_not_special():
    assert special_day(date(2026, 12, 27)) is None   # Sunday inside the break: already a weekend day
    assert special_day(date(2027, 1, 4)) is None     # school starts again
    assert special_day(date(2026, 12, 23)) is None
    assert published_day(date(2026, 12, 23)) == "wed"


def test_bridge_days_between_a_holiday_and_the_weekend():
    assert special_day(date(2027, 4, 26)) == SpecialDay.REDUCED   # Mon before Tue 27 Apr (holiday)
    assert special_day(date(2026, 6, 26)) == SpecialDay.REDUCED   # Fri after Thu 25 Jun (Statehood Day)
    assert special_day(date(2027, 6, 24)) is None                 # Thu before Fri 25 Jun: no bridge


@pytest.mark.parametrize("iso", ["2026-10-26", "2026-10-30", "2027-02-22", "2027-02-26", "2027-04-28", "2027-04-30"])
def test_school_break_weekdays_are_ordinary_days(iso):
    # Autumn, winter and May Day breaks: leaving them out of training made the Oct-Nov backtest worse
    # (bikes MAE -2.0 % -> -0.6 % vs legacy), so they train and use their weekday like any other day.
    d = date.fromisoformat(iso)
    assert special_day(d) is None
    assert published_day(d) == day_type(d)


def test_upcoming_special_days_lists_only_days_with_another_profile():
    got = upcoming_special_days(date(2026, 12, 8), days=60)
    assert got == {"2026-12-24": "sat", "2026-12-28": "sat", "2026-12-29": "sat",
                   "2026-12-30": "sat", "2026-12-31": "sat"}
