from datetime import date, timedelta
from enum import StrEnum
from functools import cache

import holidays


class DayType(StrEnum):
    MON = "mon"
    TUE = "tue"
    WED = "wed"
    THU = "thu"
    FRI = "fri"
    SAT = "sat"
    SUN = "sun"
    HOLIDAY = "holiday"


DAY_TYPES = tuple(DayType)
WEEKDAY_TYPES = DAY_TYPES[:5]

_SI_HOLIDAYS = holidays.country_holidays("SI")


@cache
def day_type(day: date) -> DayType:
    if day in _SI_HOLIDAYS:
        return DayType.HOLIDAY
    return DAY_TYPES[day.weekday()]


def upcoming_holidays(start: date, days: int = 365) -> list[str]:
    """ISO dates of Slovenian public holidays in [start, start + days), ascending."""
    window = (start + timedelta(days=i) for i in range(days))
    return [d.isoformat() for d in window if d in _SI_HOLIDAYS]


# ---- special days (review §3.5) -------------------------------------------------
#
# REDUCED weekdays (Christmas week, bridge days) have much weaker commuter demand than a normal day of
# their type. They are left out of every profile's training data, so they don't pull the normal
# profiles down for weeks afterwards, and are published as using the Saturday profile.
#
# School-break weekdays (autumn, winter, May Day) are deliberately NOT special: the review found
# nothing unusual about the autumn break, and leaving it out of training made the Oct-Nov backtest
# worse (bikes MAE vs legacy -0.6 % instead of -2.0 %). The Christmas school break is covered by
# the Christmas week.


class SpecialDay(StrEnum):
    REDUCED = "reduced"


REDUCED_PROFILE = DayType.SAT


def _is_bridge(day: date) -> bool:
    """A Monday before a Tuesday holiday or a Friday after a Thursday holiday."""
    wd = day.weekday()
    return (wd == 0 and day + timedelta(days=1) in _SI_HOLIDAYS) or (
        wd == 4 and day - timedelta(days=1) in _SI_HOLIDAYS)


@cache
def special_day(day: date) -> SpecialDay | None:
    """Kind of special weekday, or None. Weekends and public holidays are never special (they have types)."""
    if day.weekday() >= 5 or day in _SI_HOLIDAYS:
        return None
    christmas_week = (day.month == 12 and day.day >= 24) or (day.month == 1 and day.day <= 2)
    if christmas_week or _is_bridge(day):
        return SpecialDay.REDUCED
    return None


def published_day(day: date) -> DayType:
    """The profile a reader should use for this date."""
    return REDUCED_PROFILE if special_day(day) == SpecialDay.REDUCED else day_type(day)


def upcoming_special_days(start: date, days: int = 365) -> dict[str, str]:
    """ISO date -> profile, for dates in [start, start + days) that use another profile than their weekday."""
    window = (start + timedelta(days=i) for i in range(days))
    return {d.isoformat(): str(published_day(d)) for d in window if special_day(d) == SpecialDay.REDUCED}
