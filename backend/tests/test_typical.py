import json
from datetime import date, datetime, timedelta, timezone

import pytest

from bicikelj_log.models import station_list
from bicikelj_log.typical import (
    FIELDS, K_FALLBACK, LEGACY, SLOTS_PER_DAY, Profile, ProfileSet, Recipe, SlotAccumulator,
    DailySlots, SlotValues, build_profiles, empirical_k, has_any_value, local_slot, meta_document,
    profile_document, shrink, smooth_121, weight, window_days,
)
from tests.conftest import status_line as line


def ts(iso: str) -> int:
    return int(datetime.fromisoformat(iso).timestamp())


# ---- slotting -------------------------------------------------------------

def test_local_slot_uses_ljubljana_time():
    # 06:10 UTC in summer = 08:10 CEST -> slot 32
    assert local_slot(ts("2026-09-21T06:10:00+00:00")) == (date(2026, 9, 21), 32)
    # 07:10 UTC in winter = 08:10 CET -> slot 32
    assert local_slot(ts("2026-12-07T07:10:00+00:00")) == (date(2026, 12, 7), 32)


def test_local_slot_crosses_utc_midnight_into_next_local_day():
    # 22:30 UTC on Sep 21 = 00:30 local on Sep 22 -> slot 2
    assert local_slot(ts("2026-09-21T22:30:00+00:00")) == (date(2026, 9, 22), 2)


def test_local_slot_on_dst_days():
    # 2026-10-25 (25 h): 02:30 local happens twice, both land in slot 10.
    assert local_slot(ts("2026-10-25T00:30:00+00:00")) == (date(2026, 10, 25), 10)
    assert local_slot(ts("2026-10-25T01:30:00+00:00")) == (date(2026, 10, 25), 10)
    # 2027-03-28 (23 h): 01:59 CET is followed by 03:00 CEST, slots 8-11 never occur.
    assert local_slot(ts("2027-03-28T00:59:00+00:00")) == (date(2027, 3, 28), 7)
    assert local_slot(ts("2027-03-28T01:00:00+00:00")) == (date(2027, 3, 28), 12)


# ---- accumulator -----------------------------------------------------------

def test_accumulator_averages_polls_in_a_slot():
    t0 = ts("2026-09-21T06:00:00+00:00")  # 08:00 local
    acc = SlotAccumulator()
    acc.add_lines([line(t0, bikes=0, docks=20), line(t0 + 300, bikes=4, docks=16),
                   line(t0 + 600, bikes=8, docks=0)])
    v = acc.daily_values()[("1", date(2026, 9, 21), 32)]
    assert v == SlotValues(bikes=4.0, docks=12.0, p_empty=pytest.approx(1 / 3), p_full=pytest.approx(1 / 3))


def test_accumulator_dedupes_station_and_ts_within_a_file():
    t0 = ts("2026-09-21T06:00:00+00:00")
    acc = SlotAccumulator()
    acc.add_lines([line(t0, bikes=2), line(t0, bikes=2), line(t0 + 300, bikes=4)])
    assert acc.rows_read == 2
    assert acc.daily_values()[("1", date(2026, 9, 21), 32)].bikes == 3.0


def test_accumulator_excludes_not_installed_or_not_renting():
    t0 = ts("2026-09-21T06:00:00+00:00")
    acc = SlotAccumulator()
    acc.add_lines([line(t0, bikes=0, renting=False), line(t0 + 60, bikes=0, installed=False),
                   line(t0 + 300, bikes=6)])
    v = acc.daily_values()[("1", date(2026, 9, 21), 32)]
    assert v.bikes == 6.0
    assert v.p_empty == 0.0  # the non-renting zero-bike polls must not count as "empty"


def test_accumulator_only_non_renting_polls_leaves_slot_absent():
    t0 = ts("2026-09-21T06:00:00+00:00")
    acc = SlotAccumulator()
    acc.add_lines([line(t0, renting=False)])
    assert acc.daily_values() == {}


def test_accumulator_skips_bad_and_blank_lines():
    t0 = ts("2026-09-21T06:00:00+00:00")
    acc = SlotAccumulator()
    acc.add_lines([b"{not json", line(t0).encode(), b"", b"\n", json.dumps({"ts": t0}).encode()])
    assert acc.bad_lines == 2
    assert acc.rows_read == 1


def test_accumulator_counts_absurd_ts_as_bad():
    t0 = ts("2026-09-21T06:00:00+00:00")
    inf_line = line(t0).replace(f'"ts": {t0}', '"ts": Infinity')
    assert "Infinity" in inf_line
    acc = SlotAccumulator()
    acc.add_lines([line(10**20).encode(), inf_line.encode(), line(t0).encode()])
    assert acc.bad_lines == 2
    assert acc.rows_read == 1


def sv(bikes: float) -> SlotValues:
    return SlotValues(bikes, 20 - bikes, 0.0, 0.0)


# ---- window, weights and shrinkage -----------------------------------------

def test_window_is_56_local_days_before_today():
    days = window_days(date(2026, 9, 23))
    assert len(days) == 56
    assert days[0] == date(2026, 7, 29)
    assert days[-1] == date(2026, 9, 22)


def test_weight_halves_every_14_days():
    assert weight(date(2026, 9, 8), date(2026, 9, 22)) == pytest.approx(0.5)
    assert weight(date(2026, 9, 22), date(2026, 9, 22)) == 1.0


def test_weight_with_legacy_half_life():
    assert weight(date(2026, 9, 1), date(2026, 9, 22), 21) == pytest.approx(0.5)


def test_shrink():
    assert shrink(2.0, 10.0, 4.0, 2.0) == pytest.approx(7.0)
    assert shrink(8.0, 10.0, 0.0, 8.0) == pytest.approx(5.0)
    assert shrink(0.0, None, 4.0, 2.0) == 4.0
    assert shrink(0.0, None, None, 2.0) is None
    assert shrink(1.0, 3.0, None, 2.0) == 3.0


# ---- build_profiles --------------------------------------------------------

BUILD = date(2026, 9, 22)
SLOT = 32


def _golden_daily():
    # Station 1, slot 32 (08:00), weekdays Sep 14-21 2026 — real data from the spec.
    bikes = {14: 13.0, 15: 2.0, 16: 14 / 3, 17: 44 / 3, 18: 23 / 3, 21: 9.0}
    return {("1", date(2026, 9, d), SLOT): sv(b) for d, b in bikes.items()}


def test_golden_worked_example_from_spec():
    # The 2026-09 recipe (K = 2, half-life 21 days, no smoothing) still reproduces the spec's example.
    p = build_profiles(_golden_daily(), BUILD, LEGACY)
    assert p["mon"].stations["1"]["bikes"][SLOT] == pytest.approx(9.57, abs=0.01)
    assert p["mon"].days_used == pytest.approx(1.736, abs=0.001)


def test_day_type_without_own_data_equals_weekday_prior():
    daily = {k: v for k, v in _golden_daily().items() if k[1] != date(2026, 9, 18)}  # drop the Friday
    p = build_profiles(daily, BUILD)
    fri = p["fri"].stations["1"]["bikes"][SLOT]
    num = sum(weight(d, BUILD) * v.bikes for (_, d, _), v in daily.items())
    den = sum(weight(d, BUILD) for (_, d, _) in daily)
    assert fri == pytest.approx(num / den)
    assert p["fri"].days_used == 0.0


def test_holiday_without_data_equals_sunday():
    daily = {("1", date(2026, 9, 19), SLOT): sv(3.0), ("1", date(2026, 9, 20), SLOT): sv(7.0)}
    p = build_profiles(daily, BUILD)
    for f in FIELDS:
        assert p["holiday"].stations["1"][f] == p["sun"].stations["1"][f]
    assert p["holiday"].days_used == 0.0


def test_holiday_with_own_data_is_shrunk_toward_sunday():
    build = date(2026, 12, 30)
    hol, sun_day = date(2026, 12, 25), date(2026, 12, 27)
    p = build_profiles({("1", hol, SLOT): sv(2.0), ("1", sun_day, SLOT): sv(10.0)}, build)
    n = weight(hol, build)
    sun = p["sun"].stations["1"]["bikes"][SLOT]
    k = p.k["bikes"]
    assert k == K_FALLBACK  # far too little data for an empirical-Bayes K
    assert p["holiday"].stations["1"]["bikes"][SLOT] == pytest.approx((n * 2.0 + k * sun) / (n + k))
    assert p["holiday"].days_used == pytest.approx(n)


def test_holiday_data_feeds_the_weekend_group_prior():
    p = build_profiles({("1", date(2026, 12, 25), SLOT): sv(2.0)}, date(2026, 12, 30))
    hol = p["holiday"].stations["1"]["bikes"][SLOT]
    assert p["sat"].stations["1"]["bikes"][SLOT] == pytest.approx(hol)
    assert p["fri"].stations["1"]["bikes"][SLOT] is None


def test_weekend_data_does_not_leak_into_weekday_profiles():
    daily = {("1", date(2026, 9, 20), SLOT): sv(7.0)}  # a Sunday only
    p = build_profiles(daily, BUILD)
    assert p["mon"].stations["1"]["bikes"][SLOT] is None
    assert p["sat"].stations["1"]["bikes"][SLOT] == pytest.approx(7.0)


def test_holiday_date_is_excluded_from_its_weekday():
    build = date(2026, 12, 30)
    daily = {("1", date(2026, 12, 25), SLOT): sv(1.0),   # Christmas (Friday)
             ("1", date(2026, 12, 18), SLOT): sv(9.0)}   # regular Friday
    p = build_profiles(daily, build)
    assert p["fri"].stations["1"]["bikes"][SLOT] == pytest.approx(9.0)


def test_slot_with_no_data_anywhere_is_none():
    p = build_profiles(_golden_daily(), BUILD)
    assert p["mon"].stations["1"]["bikes"][SLOT + 1] is None


def test_days_outside_window_are_ignored():
    daily = {("1", date(2026, 7, 27), SLOT): sv(99.0),   # 57 days before BUILD
             ("1", BUILD, SLOT): sv(99.0),               # today (incomplete)
             ("1", date(2026, 9, 21), SLOT): sv(9.0)}
    p = build_profiles(daily, BUILD)
    assert p["mon"].stations["1"]["bikes"][SLOT] == pytest.approx(9.0)


# ---- documents -------------------------------------------------------------

INFO = {"data": {"stations": [
    {"station_id": "1", "name": [{"text": "PREŠERNOV TRG", "language": "sl"},
                                 {"text": "PRESEREN SQ", "language": "en"}],
     "lat": 46.05, "lon": 14.5, "capacity": 20},
    {"station_id": 2, "name": [{"text": "Only English", "language": "en"}],
     "lat": 46.06, "lon": 14.51, "capacity": 18},
]}}


def test_station_list_flattens_names_and_ids():
    assert station_list(INFO) == [
        {"id": "1", "name": "PREŠERNOV TRG", "lat": 46.05, "lon": 14.5, "capacity": 20},
        {"id": "2", "name": "Only English", "lat": 46.06, "lon": 14.51, "capacity": 18},
    ]


def test_profile_document_shape_rounding_and_station_set():
    bikes = [None] * SLOTS_PER_DAY
    bikes[SLOT] = 9.5678
    pe = [None] * SLOTS_PER_DAY
    pe[SLOT] = 0.12345
    prof = Profile(days_used=1.736, stations={
        "1": {"bikes": bikes, "docks": bikes, "p_empty": pe, "p_full": pe},
        "99": {"bikes": bikes, "docks": bikes, "p_empty": pe, "p_full": pe},  # not in snapshot
    })
    doc = profile_document("mon", prof, ["1", "2"])
    assert doc["profile"] == "mon"
    assert doc["days_used"] == 1.7
    assert set(doc["stations"]) == {"1", "2"}                 # 99 dropped, 2 present
    assert doc["stations"]["1"]["bikes"][SLOT] == 9.6
    assert doc["stations"]["1"]["p_empty"][SLOT] == 0.12
    assert doc["stations"]["2"]["bikes"] == [None] * SLOTS_PER_DAY  # new station: all null
    assert all(len(a) == SLOTS_PER_DAY for s in doc["stations"].values() for a in s.values())
    json.dumps(doc)  # serialisable


def test_meta_document():
    profiles = ProfileSet({dt: Profile(days_used=1.736 if dt == "mon" else 0.0, stations={})
                           for dt in ("mon", "tue", "wed", "thu", "fri", "sat", "sun", "holiday")},
                          k={"bikes": 37.04, "docks": 36.0, "p_empty": 39.0, "p_full": 90.0})
    meta = meta_document(profiles, station_list(INFO), datetime(2026, 9, 23, 1, 30, 12, tzinfo=timezone.utc))
    assert meta["generated_at"] == "2026-09-23T01:30:12Z"
    assert meta["timezone"] == "Europe/Ljubljana"
    assert (meta["slot_minutes"], meta["window_days"], meta["half_life_days"]) == (15, 56, 14)
    assert meta["k"] == 37.0  # still one number (the bikes K) for v1 readers
    assert meta["k_by_field"] == {"bikes": 37.0, "docks": 36.0, "p_empty": 39.0, "p_full": 90.0}
    assert meta["probability_smoothing"] == [1, 2, 1]
    assert meta["nowcast"] is None  # not fitted in this build
    assert meta["profiles"]["mon"] == {"days_used": 1.7}
    assert list(meta["profiles"]) == ["mon", "tue", "wed", "thu", "fri", "sat", "sun", "holiday"]
    assert meta["holidays"][0] == "2026-10-31"
    assert meta["stations"][0]["id"] == "1"


def test_has_any_value():
    nulls = {f: [None] * SLOTS_PER_DAY for f in FIELDS}
    assert has_any_value([{"stations": {"1": nulls}}]) is False
    some = dict(nulls, bikes=[1.0] + [None] * (SLOTS_PER_DAY - 1))
    assert has_any_value([{"stations": {"1": nulls}}, {"stations": {"1": some}}]) is True


# ---- 2026-12 recipe: dead sensors, empirical-Bayes K, smoothing ---------------

def test_accumulator_drops_zero_bikes_zero_docks_polls():
    # Station 3 reported 0 bikes and 0 docks for 63 h while "renting": a dead sensor, not empty and full.
    t0 = ts("2026-10-17T06:00:00+00:00")
    acc = SlotAccumulator()
    acc.add_lines([line(t0, bikes=0, docks=0), line(t0 + 300, bikes=2, docks=18)])
    v = acc.daily_values()[("1", date(2026, 10, 17), 32)]
    assert v == SlotValues(2.0, 18.0, 0.0, 0.0)
    assert acc.rows_read == 2
    assert acc.dead_polls == 1


def test_accumulator_can_keep_dead_polls_for_the_legacy_backtest():
    t0 = ts("2026-10-17T06:00:00+00:00")
    acc = SlotAccumulator(drop_dead=False)
    acc.add_lines([line(t0, bikes=0, docks=0)])
    assert acc.daily_values()[("1", date(2026, 10, 17), 32)] == SlotValues(0.0, 0.0, 1.0, 1.0)


def test_smooth_121_is_nan_aware_and_keeps_gaps():
    assert smooth_121([0.0, 1.0, 0.0, None, 0.4]) == pytest.approx([1 / 3, 0.5, 1 / 3, None, 0.4])
    assert smooth_121([None, None]) == [None, None]


def _weekday_samples(type_means: dict[str, float], noise: list[float]):
    """samples[(sid, slot, type)] = values: mean per type plus the same zero-mean noise for every type."""
    out = {}
    for sid in ("1", "2", "3"):
        for slot in range(4):
            for t, m in type_means.items():
                out[(sid, slot, t)] = [SlotValues(m + e, 20 - m - e, 0.1 + e / 100, 0.1) for e in noise]
    return out


def test_empirical_k_is_large_when_weekdays_only_differ_by_noise():
    k = empirical_k(_weekday_samples(dict.fromkeys(("mon", "tue", "wed", "thu", "fri"), 5.0), [-4, 4, -4, 4]))
    assert k["bikes"] == 1000.0  # capped: no real between-weekday difference at all


def test_empirical_k_is_sigma2_over_tau2():
    means = {"mon": 2.0, "tue": 4.0, "wed": 6.0, "thu": 8.0, "fri": 10.0}
    k = empirical_k(_weekday_samples(means, [-4.0, 4.0, -4.0, 4.0]))
    sigma2 = 64 / 3                       # sample variance of [-4, 4, -4, 4]
    tau2 = 10.0 - sigma2 / 4              # var of the type means (ddof=1) minus the noise in them
    assert k["bikes"] == pytest.approx(sigma2 / tau2)  # about 4.6


def test_empirical_k_never_goes_below_k_min():
    means = {"mon": 2.0, "tue": 4.0, "wed": 6.0, "thu": 8.0, "fri": 10.0}
    assert empirical_k(_weekday_samples(means, [-1.0, 1.0, -1.0, 1.0]))["bikes"] == 2.0


def test_empirical_k_is_none_without_enough_days():
    assert empirical_k({("1", 0, "mon"): [SlotValues(1, 1, 0, 0)]}) is None


def test_production_recipe_smooths_probabilities_but_not_counts():
    daily = {}
    for d in range(1, 22):  # three weeks of Mondays..Sundays
        day = date(2026, 9, d)
        for slot in (31, 32, 33):
            hit = slot == 32
            daily[("1", day, slot)] = SlotValues(6.0 if hit else 2.0, 10.0, 1.0 if hit else 0.0, 0.0)
    p = build_profiles(daily, BUILD)
    st = p["tue"].stations["1"]
    assert st["bikes"][31:34] == pytest.approx([2.0, 6.0, 2.0])
    assert st["p_empty"][31:34] == pytest.approx([1 / 3, 0.5, 1 / 3])
    assert st["p_empty"][30] is None  # no data there: smoothing does not invent values


def test_legacy_recipe_does_not_smooth():
    daily = {("1", date(2026, 9, 21), s): SlotValues(1.0, 1.0, float(s == 32), 0.0) for s in (31, 32, 33)}
    st = build_profiles(daily, BUILD, LEGACY)["mon"].stations["1"]
    assert st["p_empty"][31:34] == [0.0, 1.0, 0.0]


def test_fixed_k_recipe():
    daily = {("1", date(2026, 9, 21), SLOT): sv(10.0), ("1", date(2026, 9, 15), SLOT): sv(0.0)}
    p = build_profiles(daily, BUILD, Recipe(k=4.0, half_life_days=float("inf")))
    assert p.k == dict.fromkeys(FIELDS, 4.0)
    assert p.station_k == {}  # a fixed K is the same for every station
    # Monday: own mean 10 (n = 1), weekday prior 5 -> (1*10 + 4*5) / 5
    assert p["mon"].stations["1"]["bikes"][SLOT] == pytest.approx(6.0)


# ---- calibration of p_empty / p_full (review §3.2, §4.4) --------------------

from bicikelj_log.typical import (  # noqa: E402
    CAL_MIN_PAIRS, Calibration, build_calibrated, calibration_pairs, fit_calibration,
)


def test_calibration_interpolates_and_clamps():
    cal = Calibration(x=[0.1, 0.5], y=[0.05, 0.25], n=[10, 10])
    assert cal(0.0) == 0.05
    assert cal(0.3) == pytest.approx(0.15)
    assert cal(0.9) == 0.25
    assert cal(None) is None


def test_fit_calibration_maps_overconfident_p_to_observed_rate():
    # p = 0.6 was empty 30 % of the time, p = 0.0 1 % of the time.
    pairs = [(0.6, 1.0)] * 300 + [(0.6, 0.0)] * 700 + [(0.0, 1.0)] * 10 + [(0.0, 0.0)] * 990
    cal = fit_calibration(pairs)
    assert cal(0.6) == pytest.approx(0.3)
    assert cal(0.0) == pytest.approx(0.01)
    assert cal(0.3) == pytest.approx(0.155)  # interpolated between the two bins


def test_fit_calibration_is_monotone():
    # A noisy bin (0.45) that observed more than the bin above it is pooled with it.
    pairs = [(0.45, 1.0)] * 600 + [(0.45, 0.0)] * 400 + [(0.65, 1.0)] * 400 + [(0.65, 0.0)] * 600
    cal = fit_calibration(pairs)
    assert cal.y == sorted(cal.y)
    assert cal(0.45) == pytest.approx(0.5) and cal(0.65) == pytest.approx(0.5)


def test_fit_calibration_needs_enough_pairs():
    assert fit_calibration([(0.5, 1.0)] * (CAL_MIN_PAIRS - 1)) is None


def test_calibration_pairs_compare_a_build_with_its_own_day():
    day = date(2026, 9, 21)  # Monday
    daily = {("1", day, 32): SlotValues(0, 9, 1.0, 0.0), ("2", day, 32): SlotValues(3, 9, 0.0, 0.5)}
    prof = Profile(days_used=1.0, stations={
        "1": {"bikes": [None] * 96, "docks": [None] * 96, "p_empty": [0.4] * 96, "p_full": [0.1] * 96},
    })
    pairs = calibration_pairs(daily, day, prof)
    assert pairs == {"p_empty": [(0.4, 1.0)], "p_full": [(0.1, 0.0)]}  # station 2 has no prediction


def _overconfident_history(today: date) -> DailySlots:
    """Six weeks where every station-slot is empty on alternate weeks: raw p_empty swings, truth is 0.5."""
    daily = {}
    for back in range(1, 43):
        day = today - timedelta(days=back)
        empty = (back // 7) % 2 == 0
        for sid in [str(i) for i in range(30)]:
            for slot in range(32, 48):
                daily[(sid, day, slot)] = SlotValues(0.0 if empty else 5.0, 5.0, float(empty), 0.0)
    return daily


def test_build_calibrated_applies_a_map_fitted_on_past_days_only():
    today = date(2026, 12, 1)
    daily = _overconfident_history(today)
    daily[("0", today, 40)] = SlotValues(0, 0, 1.0, 1.0)  # today's partial data must not be used
    p = build_calibrated(daily, today)
    raw = build_profiles(daily, today)
    assert p.calibration["p_empty"] is not None
    assert p.calibration_days[0] == today - timedelta(days=21)
    assert p.calibration_days[-1] == today - timedelta(days=1)
    for dt in ("mon", "sat"):
        got = p[dt].stations["1"]["p_empty"][40]
        assert got == pytest.approx(p.calibration["p_empty"](raw[dt].stations["1"]["p_empty"][40]))
    assert p["mon"].stations["1"]["bikes"] == raw["mon"].stations["1"]["bikes"]  # counts untouched


def test_build_calibrated_without_enough_history_publishes_raw():
    today = date(2026, 12, 1)
    daily = {("1", today - timedelta(days=1), 40): SlotValues(1, 1, 0.5, 0.0)}
    p = build_calibrated(daily, today)
    assert p.calibration == {"p_empty": None, "p_full": None}
    assert p["mon"].stations["1"]["p_empty"] == build_profiles(daily, today)["mon"].stations["1"]["p_empty"]


def test_legacy_recipe_is_not_calibrated():
    today = date(2026, 12, 1)
    p = build_calibrated(_overconfident_history(today), today, LEGACY)
    assert p.calibration == {"p_empty": None, "p_full": None}


def test_meta_records_the_calibration_map():
    profiles = ProfileSet({dt: Profile(days_used=0.0, stations={})
                           for dt in ("mon", "tue", "wed", "thu", "fri", "sat", "sun", "holiday")},
                          k=dict.fromkeys(FIELDS, 8.0))
    profiles.calibration = {"p_empty": Calibration(x=[0.01234, 0.5], y=[0.02, 0.25], n=[900, 100]),
                            "p_full": None}
    profiles.calibration_days = [date(2026, 11, 10), date(2026, 11, 30)]
    meta = meta_document(profiles, station_list(INFO), datetime(2026, 12, 1, 1, 30, tzinfo=timezone.utc))
    assert meta["calibration"] == {
        "method": "binned isotonic, refitted nightly on the previous days' outcomes",
        "from": "2026-11-10", "to": "2026-11-30", "days": 2,
        "p_empty": {"x": [0.0123, 0.5], "y": [0.02, 0.25], "n": [900, 100]},
        "p_full": None,
    }


def test_fit_calibration_pools_sparse_bins_into_their_neighbour():
    from bicikelj_log.typical import CAL_MIN_BIN
    pairs = [(0.0, 0.0)] * 2000 + [(0.5, 0.0)] * (CAL_MIN_BIN - 1) + [(0.62, 1.0)] * 4 + [(0.86, 1.0)] * 4
    cal = fit_calibration(pairs)
    # The 0.5, 0.62 and 0.86 bins are too thin alone: they become one knot at their mean p.
    assert len(cal.x) == 2
    assert cal.n == [2000, CAL_MIN_BIN + 7]
    assert cal.y[1] == pytest.approx(8 / (CAL_MIN_BIN + 7))


# ---- nowcast lookup table (review §4.6) ---------------------------------------

from bicikelj_log.typical import NOWCAST_LEADS, NOWCAST_MIN_CELL, fit_nowcast  # noqa: E402


def test_fit_nowcast_table_from_live_bucket_and_profile_p():
    day = date(2026, 11, 30)  # Monday
    daily, stations = {}, {}
    for i in range(NOWCAST_MIN_CELL):
        sid = str(i)
        stations[sid] = {"bikes": [None] * 96, "docks": [None] * 96,
                         "p_empty": [0.25] * 96, "p_full": [0.05] * 96}
        for slot in range(96):
            # Stations that are empty at a slot stay empty: live 0 bikes -> empty later.
            daily[(sid, day, slot)] = SlotValues(0.0, 10.0, 1.0, 0.0)
    table = fit_nowcast(daily, {day: Profile(1.0, stations)}, calibration={"p_empty": None, "p_full": None})
    assert table["leads_min"] == [15 * lead for lead in NOWCAST_LEADS]
    lead = NOWCAST_LEADS.index(4)
    assert table["p_empty"][lead][0][2] == 1.0      # live 0 bikes, profile p_empty in [0.2, 0.3)
    assert table["p_empty"][lead][3][2] is None     # no station had 3 bikes: unknown, not 0
    assert table["p_full"][lead][6][0] == 0.0       # 10 free docks (bucket 6+), p_full in [0, 0.1)


def test_fit_nowcast_uses_the_previous_day_across_midnight():
    day = date(2026, 12, 1)
    stations, daily = {}, {}
    for i in range(NOWCAST_MIN_CELL):
        sid = str(i)
        stations[sid] = {"bikes": [None] * 96, "docks": [None] * 96, "p_empty": [0.0] * 96, "p_full": [0.0] * 96}
        daily[(sid, day, 0)] = SlotValues(0.0, 5.0, 1.0, 0.0)
        daily[(sid, day - timedelta(days=1), 95)] = SlotValues(2.0, 5.0, 0.0, 0.0)  # 15 min earlier
    table = fit_nowcast(daily, {day: Profile(1.0, stations)}, calibration={"p_empty": None, "p_full": None})
    assert table["p_empty"][0][2][0] == 1.0


def test_fit_nowcast_reads_profile_p_after_calibration():
    day = date(2026, 11, 30)
    stations, daily = {}, {}
    for i in range(NOWCAST_MIN_CELL):
        sid = str(i)
        stations[sid] = {"bikes": [None] * 96, "docks": [None] * 96, "p_empty": [0.9] * 96, "p_full": [0.0] * 96}
        daily[(sid, day, 10)] = SlotValues(1.0, 5.0, 0.0, 0.0)
        daily[(sid, day, 11)] = SlotValues(1.0, 5.0, 0.5, 0.0)
    halve = Calibration(x=[0.0, 1.0], y=[0.0, 0.5], n=[1, 1])
    table = fit_nowcast(daily, {day: Profile(1.0, stations)}, calibration={"p_empty": halve, "p_full": None})
    assert table["p_empty"][0][1][4] == 0.5  # 0.9 calibrated to 0.45 -> decile 4


# ---- special days in the build ------------------------------------------------

def test_special_days_do_not_train_any_profile():
    build = date(2027, 1, 5)
    daily = {("1", date(2026, 12, 28), SLOT): sv(1.0),   # Monday in the Christmas week: reduced
             ("1", date(2027, 1, 4), SLOT): sv(9.0)}     # ordinary Monday
    p = build_profiles(daily, build)
    assert p["mon"].stations["1"]["bikes"][SLOT] == pytest.approx(9.0)
    assert p["sat"].stations["1"]["bikes"][SLOT] is None
    assert p["mon"].days_used == pytest.approx(weight(date(2027, 1, 4), build))


def test_school_break_days_still_train_their_weekday():
    build = date(2026, 11, 3)
    daily = {("1", date(2026, 10, 27), SLOT): sv(1.0),   # Tuesday in the autumn break
             ("1", date(2026, 10, 20), SLOT): sv(9.0)}
    p = build_profiles(daily, build, Recipe(k=0.0, half_life_days=float("inf")))
    assert p["tue"].stations["1"]["bikes"][SLOT] == pytest.approx(5.0)


def test_meta_publishes_upcoming_special_days():
    profiles = ProfileSet({dt: Profile(days_used=0.0, stations={})
                           for dt in ("mon", "tue", "wed", "thu", "fri", "sat", "sun", "holiday")},
                          k=dict.fromkeys(FIELDS, 8.0))
    meta = meta_document(profiles, station_list(INFO), datetime(2026, 12, 8, 1, 30, tzinfo=timezone.utc))
    assert meta["special_days"]["2026-12-24"] == "sat"
    assert "2026-12-25" not in meta["special_days"]  # holidays stay in "holidays"
    assert meta["holidays"][0] == "2026-12-25"


# ---- spread and per-station confidence (review §3.6, §3.8) ------------------

from bicikelj_log.typical import SPREAD_FIELDS, SPREAD_MIN_DAYS, weighted_quantile  # noqa: E402


def test_weighted_quantile():
    assert weighted_quantile([(1.0, 5.0), (1.0, 1.0), (1.0, 3.0), (1.0, 9.0)], 0.1) == 1.0
    assert weighted_quantile([(1.0, 5.0), (1.0, 1.0), (1.0, 3.0), (1.0, 9.0)], 0.9) == 9.0
    assert weighted_quantile([(1.0, 1.0), (3.0, 7.0)], 0.5) == 7.0  # heavy weight wins


def test_spread_is_p10_p90_of_the_group_days_around_the_profile():
    build = date(2026, 9, 22)
    daily = {}
    for i, d in enumerate(range(1, 22)):  # Sep 1-21, weekdays only
        day = date(2026, 9, d)
        if day.weekday() < 5:
            daily[("1", day, SLOT)] = sv(float(i % 10))  # values spread over 0..9
    p = build_profiles(daily, build, Recipe(half_life_days=float("inf")))
    st = p["wed"].stations["1"]
    assert set(SPREAD_FIELDS) <= set(st)
    lo, hi, mid = st["bikes_p10"][SLOT], st["bikes_p90"][SLOT], st["bikes"][SLOT]
    assert 0 <= lo < mid < hi <= 9.5
    assert st["bikes_p10"][SLOT + 1] is None  # no data in that slot


def test_spread_needs_enough_days():
    daily = {("1", date(2026, 9, d), SLOT): sv(float(d)) for d in range(14, 14 + SPREAD_MIN_DAYS - 1)
             if date(2026, 9, d).weekday() < 5}
    st = build_profiles(daily, BUILD)["mon"].stations["1"]
    assert st["bikes_p10"][SLOT] is None and st["bikes_p90"][SLOT] is None


def test_profile_document_rounds_spread_to_whole_numbers():
    vals = [None] * SLOTS_PER_DAY
    vals[SLOT] = 3.4
    prof = Profile(days_used=1.0, stations={"1": {
        "bikes": vals, "docks": vals, "p_empty": vals, "p_full": vals,
        "bikes_p10": vals, "bikes_p90": vals, "docks_p10": vals, "docks_p90": vals}})
    doc = profile_document("mon", prof, ["1", "2"])
    assert doc["stations"]["1"]["bikes_p10"][SLOT] == 3
    assert json.dumps(doc["stations"]["1"]["bikes_p90"][SLOT]) == "3"
    assert set(doc["stations"]["2"]) == set(FIELDS) | set(SPREAD_FIELDS)


def test_station_days_used_flags_new_and_reinstated_stations():
    build = date(2026, 12, 1)
    daily = {}
    for back in range(1, 57):
        day = build - timedelta(days=back)
        daily[("old", day, SLOT)] = sv(5.0)
        if back <= 3:  # back from a long outage three days ago
            daily[("new", day, SLOT)] = sv(5.0)
    p = build_profiles(daily, build)
    assert p.station_days_used["old"] == pytest.approx(sum(p[dt].days_used for dt in p))
    assert p.station_days_used["new"] == pytest.approx(sum(weight(build - timedelta(days=b), build) for b in (1, 2, 3)))
    meta = meta_document(p, [{"id": "old", "name": "A", "lat": 0, "lon": 0, "capacity": 10},
                             {"id": "new", "name": "B", "lat": 0, "lon": 0, "capacity": 10},
                             {"id": "none", "name": "C", "lat": 0, "lon": 0, "capacity": 10}],
                         datetime(2026, 12, 1, 1, 30, tzinfo=timezone.utc))
    by_id = {s["id"]: s for s in meta["stations"]}
    assert by_id["old"]["low_confidence"] is False
    assert by_id["new"]["low_confidence"] is True
    assert by_id["none"] == {"id": "none", "name": "C", "lat": 0, "lon": 0, "capacity": 10,
                             "days_used": 0.0, "low_confidence": True}
    assert by_id["new"]["days_used"] == round(p.station_days_used["new"], 1)


# ---- per-station K (spec 2026-12-09) ---------------------------------------------

from bicikelj_log.typical import (  # noqa: E402
    GLOBAL_K, K_MAX, K_MIN, STATION_K_WEIGHT, station_k,
)


def _weekend_samples(station_means: dict[str, tuple[float, float, float]]):
    """samples[(sid, slot, type)]: Saturday mean, Sunday mean and noise e as values m - e, m + e, m - e, m + e."""
    out = {}
    for sid, (sat, sun, e) in station_means.items():
        for slot in range(4):
            for t, m in (("sat", sat), ("sun", sun)):
                out[(sid, slot, t)] = [SlotValues(m + x, 20 - m - x, 0.1, 0.1) for x in (-e, e, -e, e)]
    return out


def test_station_k_is_sigma2_over_a_mix_of_own_and_system_tau2():
    # A: Sat 6 / Sun 4, noise ±2 -> σ² = 16/3, τ² = 2 - (16/3)/4 = 2/3.
    # B: Sat = Sun = 5, noise ±4 -> σ² = 64/3, τ² = -(64/3)/4 < 0.
    # System: σ² = 40/3, τ² = 1 - (40/3)/4 < 0, clipped to 0 in the mix.
    samples = {"weekend": _weekend_samples({"A": (6.0, 4.0, 2.0), "B": (5.0, 5.0, 4.0)})}
    ks = station_k(samples, 0.5, dict.fromkeys(FIELDS, 8.0))
    assert ks["A"]["weekend"]["bikes"] == pytest.approx((16 / 3) / (0.5 * 2 / 3))  # 16
    assert ks["B"]["weekend"]["bikes"] == K_MAX  # only noise: fully pooled
    assert set(ks["A"]) == {"weekend"}


def test_station_k_with_full_own_weight_is_the_stations_own_empirical_k():
    samples = _weekend_samples({"A": (6.0, 4.0, 2.0), "B": (5.0, 5.0, 4.0)})
    ks = station_k({"weekend": samples}, 1.0, dict.fromkeys(FIELDS, 8.0))
    own = empirical_k({key: v for key, v in samples.items() if key[0] == "A"})
    assert ks["A"]["weekend"] == pytest.approx(own)
    assert ks["A"]["weekend"]["bikes"] == pytest.approx(8.0)


def test_station_k_with_no_own_weight_uses_the_system_tau2_and_own_sigma2():
    # System τ² > 0 here: A's Sat/Sun gap (4) dominates. B's own σ² is 64/3.
    samples = _weekend_samples({"A": (7.0, 3.0, 1.0), "B": (5.0, 5.0, 4.0)})
    ks = station_k({"weekend": samples}, 0.0, dict.fromkeys(FIELDS, 8.0))
    sigma2_sys = (4 / 3 + 64 / 3) / 2
    tau2_sys = (8.0 + 0.0) / 2 - sigma2_sys / 4  # 7/6
    assert ks["B"]["weekend"]["bikes"] == pytest.approx((64 / 3) / tau2_sys)  # about 18
    assert ks["A"]["weekend"]["bikes"] == K_MIN  # (4/3) / τ²_sys < 2


def test_station_k_without_enough_data_falls_back():
    one_day = {("A", 0, "mon"): [sv(1.0)], ("A", 0, "tue"): [sv(3.0)]}  # no day-to-day variance yet
    fallback = dict.fromkeys(FIELDS, 8.0)
    ks = station_k({"weekday": one_day, "weekend": _weekend_samples({"A": (6.0, 4.0, 2.0)})}, 0.5, fallback)
    assert ks["A"]["weekday"] == fallback
    assert ks["A"]["weekend"]["bikes"] == pytest.approx((16 / 3) / (2 / 3))  # alone, A is the system


FLAT = [f"B{i}" for i in range(9)]


def _two_weekend_stations(build: date) -> DailySlots:
    """Eight weekends before `build`: A empties on Sundays (Sat 10, Sun 0, ±1); stations B0..B8 average
    5 on both days, ±4 from day to day (Saturday and Sunday of a weekend on opposite sides)."""
    daily: DailySlots = {}
    for back in range(1, 57):
        day = build - timedelta(days=back)
        if day.weekday() < 5:
            continue
        e = 1.0 if back % 2 else -1.0
        for slot in range(SLOT, SLOT + 4):
            daily[("A", day, slot)] = sv((10.0 if day.weekday() == 5 else 0.0) + e)
            for sid in FLAT:
                daily[(sid, day, slot)] = sv(5.0 + 4 * e)
    return daily


def test_station_with_a_real_sunday_difference_keeps_it():
    build = date(2026, 9, 22)
    daily = _two_weekend_stations(build)
    per_station, one_k = build_profiles(daily, build), build_profiles(daily, build, GLOBAL_K)
    assert per_station.station_k["A"]["weekend"]["bikes"] == K_MIN
    k_flat = per_station.station_k["B0"]["weekend"]["bikes"]
    assert k_flat > 10 * K_MIN and k_flat > one_k.k["bikes"]  # noise only: pooled harder than before
    sun_a = per_station["sun"].stations["A"]["bikes"][SLOT]
    assert sun_a < one_k["sun"].stations["A"]["bikes"][SLOT]  # closer to A's real Sunday (about 0)
    assert sun_a < 2.5
    sat_b, sun_b = (per_station[dt].stations["B0"]["bikes"][SLOT] for dt in ("sat", "sun"))
    one_sat_b, one_sun_b = (one_k[dt].stations["B0"]["bikes"][SLOT] for dt in ("sat", "sun"))
    assert abs(sat_b - sun_b) < abs(one_sat_b - one_sun_b)  # its noise is pooled away more


def test_holidays_still_use_the_system_k():
    build = date(2026, 9, 22)
    daily = _two_weekend_stations(build)
    hol = date(2026, 8, 15)  # Assumption Day, a Saturday
    daily = {key: v for key, v in daily.items() if key[1] != hol}
    daily[("A", hol, SLOT)] = sv(3.0)
    p = build_profiles(daily, build)
    n = weight(hol, build)
    sun = p["sun"].stations["A"]["bikes"][SLOT]
    k = p.k["bikes"]
    assert k != p.station_k["A"]["weekend"]["bikes"]
    assert p["holiday"].stations["A"]["bikes"][SLOT] == pytest.approx((n * 3.0 + k * sun) / (n + k))


def test_meta_publishes_station_k():
    build = date(2026, 9, 22)
    p = build_profiles(_two_weekend_stations(build), build)
    stations = [{"id": sid, "name": sid, "lat": 0, "lon": 0, "capacity": 20} for sid in ("A", "B0", "C")]
    meta = meta_document(p, stations, datetime(2026, 9, 22, 1, 30, tzinfo=timezone.utc))
    assert meta["station_k_weight"] == STATION_K_WEIGHT
    by_id = {s["id"]: s for s in meta["stations"]}
    assert by_id["A"]["k"] == {"weekend": K_MIN}  # bikes K per group the station has data for
    assert by_id["B0"]["k"] == {"weekend": round(p.station_k["B0"]["weekend"]["bikes"], 1)}
    assert "k" not in by_id["C"]  # no data: nothing estimated
    one_k = meta_document(build_profiles(_two_weekend_stations(build), build, GLOBAL_K), stations,
                          datetime(2026, 9, 22, 1, 30, tzinfo=timezone.utc))
    assert one_k["station_k_weight"] is None
    assert all("k" not in s for s in one_k["stations"])
