# Analytics Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an Analytics page that shows how the bike-share system is used, for any recorded date
range and for weekdays or weekends, with past weather beside it.

**Architecture:** The nightly job condenses the published history files into one small JSON file per
month, and saves past weather from ARSO in separate files. The browser loads the months it needs and does all aggregation in pure functions. The page
lives at `#analytics` beside the existing map app, which stays mounted while hidden.

**Tech Stack:** Python 3.12, azure-storage-blob, pytest; Vite 8, React 19, TypeScript, visx,
mapbox-gl 3, Vitest. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-22-analytics-page-design.md`. Read it first; its "Metric
definitions" and "Data contract" sections are binding.

**Paths:** relative to the repo root. `npm` runs in `frontend/`. `pytest` runs from the root as
`pytest backend -v`. Azurite tests skip when Azurite isn't running; start it as in the README.

**Pull requests:** Tasks 1–4 are the backend PR, Tasks 5–10 the frontend PR. Merge the second only
after the backfills (Task 4, rollout note). Do not deploy, run anything against Azure, or push without
the user's go-ahead.

## Global Constraints

- All dates and hours are `Europe/Ljubljana`, whatever the device time zone (`npm test` runs in New
  York time on purpose). Calendar arithmetic on `YYYY-MM-DD` strings goes through UTC.
- `typical/v1/` changes are additive: only `analytics/index.json`, `analytics/YYYY-MM.json`,
  `weather/YYYY-MM.json` and `weather/daily.json`.
- Weather is optional everywhere: no weather failure may block, change or delay bike data, fail the
  job, or overwrite a saved value with a null.
- Tests never call ARSO.
- Backend constants: `MAX_INTERVAL_S = 600`, `RESTOCK_MIN_BIKES = 8`, `RESTOCK_MAX_STEPS = 3`,
  `RESTOCK_WINDOW_S = 1000`, `DAYTIME = range(6, 22)`.
- Frontend constants: `COMPLETE_MINUTES = 1296`, `COVERED_HOUR_MINUTES = 45`,
  `COMPLETE_STATION_SHARE = 0.9`, `MIN_DAYS_SHARE = 0.5`, `MAX_DAILY_BARS = 92`, `RANKED = 8`,
  `NET_LISTED = 5`, `NET_NEUTRAL = 0.5`, `WINDOWS = { morning: [6, 10], afternoon: [14, 18] }`
  (end hour exclusive).
- Colours: weekdays `#0f7a5a`, weekends & holidays `#7a4fb5`, gain `#2563a8`, loss `#b4540a`,
  neutral `#7b8a8f`, rain `#2563a8`, temperature `#4e6167`. Never colour alone. Never the availability palette.
- Copy, verbatim: every string in the spec's "Copy the page must carry" and "States", and the filter
  labels `4 weeks`, `3 months`, `All`, `All days`, `Weekdays`, `Weekends & holidays`, `Morning`,
  `Afternoon`. The credit `Vir: ARSO` stays in Slovenian.
- Breakpoint `(min-width: 640px)` through `useIsDesktop`; tap targets at least 44 px on phones;
  animations respect `prefers-reduced-motion`.
- No estimated trips or arrows anywhere.

## Review Focus

1. **A month fails to load** while others succeed: an error with Retry, never totals from part of the
   range. Test in Task 6.
2. **Fast filter changes**: an earlier, slower month request must not replace the newer selection.
   Test in Task 6.
3. **Start date after end date**: the other end moves along; never an empty or crashing page. Test in
   Task 5.
4. **A selection with no complete day** (2026-09-11 alone): the message, not `0` or `NaN`. Tests in
   Tasks 5 and 7.
5. **Map → Analytics → Map** keeps the planned trip and station, and nothing polls the live feed
   meanwhile. Tests in Task 10.

ARSO's lateness, gaps, month boundaries and failures are covered by the tests of Tasks 4 and 9.

## File map

| File | Responsibility |
|---|---|
| `backend/src/bicikelj_log/analytics.py` | Day summary, month document, publishing |
| `backend/src/bicikelj_log/backfill_analytics.py` | One-off command |
| `backend/src/bicikelj_log/weather.py`, `backfill_weather.py` | Fetch, parse, merge and publish weather |
| `backend/src/bicikelj_log/storage.py` | Read public JSON, list published months |
| `frontend/src/analytics/data.ts` | Types, parsing, fetching |
| `frontend/src/analytics/range.ts` | Dates, presets, day filter |
| `frontend/src/analytics/metrics.ts` | All aggregation, no React |
| `frontend/src/analytics/useAnalytics.ts` | Loading and load state |
| `frontend/src/analytics/weather.ts`, `useWeather.ts`, `WeatherEffect.tsx` | Weather parsing, comparison, loading, section |
| `frontend/src/analytics/{AnalyticsPage,Filters,TrendChart,HourChart,Rankings,NetFlow,NetMap}.tsx`, `analytics.css` | UI |
| `frontend/src/Root.tsx` | Switches between map and analytics |

---

### Task 1: Summarise one day

**Files:**
- Create: `backend/src/bicikelj_log/analytics.py`
- Test: `backend/tests/test_analytics.py`

**Interfaces:**
- Consumes: the history document of `history.day_document`: `{"date", "ts", "stations": {id: {"bikes", "docks"}}}`;
  `typical.TZ`; `daytypes.day_type`, `daytypes.special_day`.
- Produces:
  - `restock_steps(steps: list[int | None], ts: list[int]) -> set[int]`, where `steps[i]` is the
    change between `ts[i]` and `ts[i + 1]`
  - `day_summary(doc: dict) -> dict` with keys `date`, `day_type`, `reduced`, `intervals`, `minutes`, and
    `stations: {id: {"pickups": [24], "returns": [24], "added", "removed", "steps", "polls", "empty", "full"}}`
  - `month_document(month: str, summaries: list[dict]) -> dict` in the spec's format

- [ ] **Step 1: Write the failing tests**

```python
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
```

- [ ] **Step 2: Run them.** `pytest backend/tests/test_analytics.py -v`. Expected: import error.

- [ ] **Step 3: Implement.** Pure functions, standard library only. `restock_steps` collects windows
  of length 1, then 2, then 3, skipping any that contains one already collected. Sum the seconds per
  hour first and round to minutes at the end. The module docstring documents the two files, like
  `history.py` does.

- [ ] **Step 4: Run them again.** Expected: PASS.

- [ ] **Step 5: Commit** `feat(backend): summarise a recorded day for analytics`.

---

### Task 2: Publish months nightly

**Files:**
- Modify: `backend/src/bicikelj_log/storage.py`, `backend/src/bicikelj_log/analytics.py`,
  `backend/src/bicikelj_log/build_typical.py` (`main` and the module docstring)
- Test: `backend/tests/test_analytics.py`, `backend/tests/test_storage.py`,
  `backend/tests/test_build_typical.py`

**Interfaces:**
- Consumes: Task 1; `PublicStore.publish_json`, `PublicStore.history_days`.
- Produces:
  - `storage.ANALYTICS_PREFIX = "analytics/"`
  - `PublicStore.read_json(name: str) -> dict | None`: `None` if the blob doesn't exist
  - `PublicStore.published_months(prefix: str) -> list[str]`: published `{prefix}YYYY-MM`, ascending,
    ignoring other names
  - `analytics.publish_month(public, month: str) -> int`: the number of days written; with 0, nothing
    is published
  - `analytics.publish_analytics_index(public) -> None`
  - `analytics.publish_current_month(public, *, now: datetime) -> int`: an exit code

- [ ] **Step 1: Write the failing tests**

`FakePublic` in `test_analytics.py` keeps a dict of published documents plus the write order, and
implements the store methods. It is built from `history` (dates, each with a small default day) or
from ready `docs`.

```python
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
```

In `test_storage.py`, on Azurite: `read_json` returns what `publish_json` wrote (including `Š`) and
`None` for a missing name; `published_months("analytics/")` is `["2026-09", "2026-10"]` after publishing those
two and `analytics/index`; `history_days()` is unaffected by them.

In `test_build_typical.py`, extend `test_main_runs_both_steps_and_fails_if_either_does` to three
steps. `ran == ["typical", "history", "analytics"]` in every case, and the exit code is 1 when only
the analytics step fails.

- [ ] **Step 2: Run them.** `pytest backend -v`. Expected: the new tests FAIL.

- [ ] **Step 3: Implement.** Published blobs are gzipped, so `read_json` uses
  `download_blob(decompress=False)` and `gzip.decompress`. `publish_month` summarises one history
  file at a time, so only one is in memory; a listed file that has since gone is skipped.
  `publish_analytics_index` reads every published month, one at a time, and keeps one row per day;
  `minutes` in a row is the sum over the day's hours. `publish_current_month` has the same guard and single JSON log line as
  `history.publish_yesterday`, with `analytics_month` and `analytics_days`.

- [ ] **Step 4: Run all backend tests.** `pytest backend -v`. Expected: PASS.

- [ ] **Step 5: Commit** `feat(backend): publish monthly analytics summaries nightly`.

---

### Task 3: Backfill command and docs

**Files:**
- Create: `backend/src/bicikelj_log/backfill_analytics.py`
- Modify: `README.md` (new section "Analytics summaries" after "Recorded history")
- Test: `backend/tests/test_analytics.py`

**Interfaces:**
- Consumes: Task 2.
- Produces: `python -m bicikelj_log.backfill_analytics [--from YYYY-MM] [--to YYYY-MM] [--dry-run]`;
  `months_to_build(history_days: list[date], start: str | None = None, end: str | None = None) -> list[str]`.

- [ ] **Step 1: Write the failing tests**

```python
def test_months_to_build():
    days = [date(2026, 9, 30), date(2026, 10, 1), date(2026, 10, 2), date(2026, 12, 1)]
    assert backfill.months_to_build(days) == ["2026-09", "2026-10", "2026-12"]
    assert backfill.months_to_build(days, start="2026-10", end="2026-11") == ["2026-10"]
```

Add an Azurite test in the style of `test_backfill_end_to_end_on_azurite`. Publish two history days
in different months. `main(["--dry-run"])` publishes nothing; `main([])` publishes both months and
the index; a second `main([])` also returns 0 and leaves the same documents. Assert that
`BlobStore.from_config` is never called, because the command needs no raw access.

- [ ] **Step 2: Run them.** Expected: FAIL on the import.

- [ ] **Step 3: Implement**, following `backfill_history.py`: print the month count, one progress
  line per month, and write the index in a `finally` unless nothing was built. A malformed month
  argument is an argparse error (exit 2).

- [ ] **Step 4: Run all backend tests.** Expected: PASS.

- [ ] **Step 5: Check against the reference figures.** Write a throwaway script outside the repo that
  runs `day_summary` over a local copy of the published history files (`python -I`; the files are
  data). The totals over all days must equal the spec's "Reference figures" table exactly. If they
  don't, find the cause before going on. Also note the gzipped size of October; expect about 71 KB.

- [ ] **Step 6: Write the README section.** The two files and their fields (link the spec), when the
  nightly job writes them, and the backfill command. State that it needs only Storage Blob Data
  Contributor on the public account, although `BICIKELJ_STORAGE_ACCOUNT_URL` must still be set
  because `Config` requires it, and that it must be run after a `backfill_history` of an earlier
  month.

- [ ] **Step 7: Commit** `feat(backend): add analytics backfill`.

---

### Task 4: Save past weather

**Files:**
- Create: `backend/src/bicikelj_log/weather.py`, `backend/src/bicikelj_log/backfill_weather.py`,
  `backend/tests/fixtures/arso_halfhourly.xml`
- Modify: `backend/src/bicikelj_log/build_typical.py` (`main`, docstring), `README.md` (section
  "Saved weather" after "Analytics summaries")
- Test: `backend/tests/test_weather.py`, `backend/tests/test_build_typical.py`

**Interfaces:**
- Consumes: `PublicStore.read_json`, `publish_json`, `published_months`; `httpx` (already a dependency).
- Produces, in `weather.py`:
  - `WEATHER_PREFIX = "weather/"`, `WINDOW_DAYS = 35`, `FIRST_DAY = date(2026, 9, 11)`
  - `parse_arso(text: str) -> tuple[dict[int, float], dict[int, float]]`: rain and temperature by the
    label's epoch second; `ValueError` for any other shape
  - `hourly_days(rain, temp, start: date, end: date) -> list[dict]`: `{"date", "rain": [24], "temp": [24]}`,
    without days that have no value
  - `merge_days(old: list[dict], new: list[dict]) -> list[dict]`
  - `daytime(day: dict) -> dict`: `{"date", "rain", "temp"}`, one decimal
  - `fetch_arso(client: httpx.Client, start: date, end: date) -> str`
  - `update_weather(public, client, start: date, end: date) -> int`: days received
  - `publish_recent_weather(public, *, now: datetime, client: httpx.Client | None = None) -> bool`:
    logs one line, never raises
  - `python -m bicikelj_log.backfill_weather [--from YYYY-MM-DD] [--to YYYY-MM-DD]`

- [ ] **Step 1: Save the fixture.** An excerpt of a real response (2026-12-18, labels 06:10–07:00
  CET), all on one line in the original:

```xml
<?xml version="1.0" encoding="UTF-8"?><pujs><![CDATA[AcademaPUJS.set( { baseurl:"./icons/", gen:"ACADEMA.AEP.getGenerators('archive').genTerminData('yyyy-MM-dd HH:mm')", datatype:"halfhourly", o:[ "p0" , "p1" ], params:{p0:{ pid:"2", name:"t2m_termin", s:"T", l:"temperature at 2m (°C)", unit:"°C"},p1:{ pid:"26", name:"padavine", s:"precipitation", l:"precipitation accumulation (mm)", unit:"mm"}}, points:{_1828:{_119370610:{p0:"8.6"}, _119370620:{p0:"8.5"}, _119370630:{p0:"8.5", p1:"0"}, _119370640:{p0:"8.5"}, _119370650:{p0:"8.4"}, _119370660:{p0:"8.3", p1:"0.1"}}}})]]></pujs>
```

- [ ] **Step 2: Write the failing tests.** The helper `arso_doc(rows)` builds the same envelope from
  `{"YYYY-MM-DD HH:MM" (CET label): (temp | None, rain | None)}`. `full(start, end, rain="0", temp="5")`
  fills every label in a local date range.

```python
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
```

  Also, with `httpx.MockTransport` and the `FakePublic` of `test_analytics.py` (move it to
  `conftest.py`):
- The 25-hour day sums four half-hours into hour 2, and in March hour 2 is `None`.
- `now` on 2 December: one request, `d1` one day before the 35-day window and `d2` one day after
  yesterday (labels are CET, and a day's last label is the next midnight). It completes
  30 November in `weather/2026-11` **and** adds 1 December in `weather/2026-12`. `weather/daily` is
  written last and covers both months.
- HTTP 500 after one retry, a timeout, an HTML page, and a response with only empty rows: each
  returns `False`, logs `"ok": false`, and leaves the published documents exactly as they were.
- `read_json` raising for one of the months: nothing is published.
- Running twice with the same response gives identical documents.
- The backfill over September–December sends one request per month, and with `--from 2026-11-29
  --to 2026-12-02` touches only those two months.
- In `test_build_typical.py`: weather runs last, and `main()` returns 0 when only weather fails.

- [ ] **Step 3: Run them.** `pytest backend/tests/test_weather.py backend/tests/test_build_typical.py -v`.
  Expected: FAIL.

- [ ] **Step 4: Implement.** Match the rows with regular expressions; the body is not JSON. Accept a
  value only if it is a number within 0–200 mm or −40–50 °C; anything else is missing. A label
  belongs to the local hour that contains the moment just before it. Read and merge every month
  before writing the first. Use a 60 s timeout and one retry. The log line has `weather_days` and
  `weather_through` (the last day with known daytime rain). The backfill returns 1 if any month
  failed, after trying the rest.

- [ ] **Step 5: Run all backend tests.** Expected: PASS.

- [ ] **Step 6: Check against ARSO once**, writing to Azurite or a throwaway fake store and not to
  Azure: backfill 2026-09-11 to 2026-12-20 and compare. All 101 days have known daytime rain; for at
  least 95 % of days, the sum of the hourly rain from 07:00 to 07:00 CET is within 0.3 mm of ARSO's
  own daily figure (same URL with `vars=85&group=dailyData0&type=daily`). The four files total about
  5 KB gzipped.

- [ ] **Step 7: Write the README section**: source, credit and terms, the files, lateness, the
  35-day window, the backfill, and what to do if ARSO can't be reached from Azure (spec, "Saving").

- [ ] **Step 8: Commit** `feat(backend): save past weather from ARSO`.

**Rollout note, for the user and not the implementer:** after this PR is merged and its image is
built, run `backfill_analytics` and `backfill_weather` once. Check that `analytics/index.json` lists
four months and `weather/daily.json` starts on 2026-09-11. After the next nightly run, look at the
weather line in its log. Then merge the frontend PR.

---

### Task 5: Frontend data and calculations

**Files:**
- Create: `frontend/src/analytics/data.ts`, `range.ts`, `metrics.ts`, `testData.ts`
- Modify: `frontend/src/data/api.ts` (`DataError` gains `status?: number`, set by `getJson` for a
  non-OK response), `frontend/src/trip/time.ts` (export `addDays`)
- Test: `frontend/src/analytics/{data,range,metrics}.test.ts`, `frontend/src/data/api.test.ts`

**Interfaces — Produces:**

```ts
// data.ts
export type DayType = Day | 'holiday';
export interface StationDay {
  pickups: number[]; returns: number[]; // 24 each
  added: number; removed: number; steps: number; polls: number; empty: number; full: number;
}
export interface AnalyticsDay {
  date: string; dayType: DayType; intervals: number; minutes: number[];
  stations: Record<string, StationDay>; // absent stations left out
}
export interface IndexDay { date: string; dayType: DayType; reduced: boolean; minutes: number; daytimePickups: number }
export interface AnalyticsIndex { first: string; last: string; months: string[]; days: IndexDay[] }
export function parseIndex(x: unknown): AnalyticsIndex;
export function parseMonth(x: unknown, month: string): AnalyticsDay[];
export function fetchIndex(baseUrl: string): Promise<AnalyticsIndex>;
export function fetchMonth(baseUrl: string, month: string): Promise<AnalyticsDay[]>;

// range.ts
export interface DateRange { from: string; to: string } // inclusive
export type Preset = '4w' | '3m' | 'all';
export type DayFilter = 'all' | 'weekday' | 'off';
export function presetRange(preset: Preset, index: AnalyticsIndex): DateRange;
export function activePreset(range: DateRange, index: AnalyticsIndex): Preset | null;
export function withFrom(range: DateRange, from: string, index: AnalyticsIndex): DateRange;
export function withTo(range: DateRange, to: string, index: AnalyticsIndex): DateRange;
export function monthsIn(range: DateRange, index: AnalyticsIndex): string[];
export function isOff(day: AnalyticsDay): boolean; // sat, sun, holiday
export function selectDays(days: AnalyticsDay[], range: DateRange, filter: DayFilter): AnalyticsDay[];

// metrics.ts — every function takes the selected days
export function isComplete(day: AnalyticsDay): boolean;
export interface Summary {
  completeDays: number; partialDays: number; pickupsPerDay: number;
  busiest: { date: string; pickups: number }; emptyShare: number; fullShare: number; addedPerDay: number;
}
export function summarize(days: AnalyticsDay[]): Summary | null; // null without a complete day
export interface TrendBar { from: string; to: string; pickups: number | null; partial: boolean }
export function trend(days: AnalyticsDay[], range: DateRange): { unit: 'day' | 'week'; bars: TrendBar[] };
export type Hourly = (number | null)[]; // 24
export function hourly(days: AnalyticsDay[]): { weekday: Hourly | null; off: Hourly | null };
export interface Ranked { id: string; value: number }
export function rankings(days: AnalyticsDay[]): { busiest: Ranked[]; empty: Ranked[]; full: Ranked[] };
export type NetWindow = 'morning' | 'afternoon';
export function netByStation(days: AnalyticsDay[], window: NetWindow): Ranked[]; // most gained first
```

- [ ] **Step 1: Write the test data helper.** `testData.ts` exports
  `makeDay(date, dayType, overrides?)`. It gives a complete day (`intervals: 287`, `minutes` 60 each)
  with stations `1` and `2`. Station 1 has 2 pickups at 8:00 and 1 return at 16:00; station 2 has 3
  returns at 8:00. Both have `steps: 287`, `polls: 192`, `empty: 48`, `full: 0`, `added: 9`,
  `removed: 0`. It also exports `makeMonthDoc(month, days)`, which gives the wire format.

- [ ] **Step 2: Write the failing tests**

`data.test.ts`:
- `parseMonth(makeMonthDoc('2026-10', [day]), '2026-10')` equals `[day]`; a `null` column entry
  leaves the station out.
- It throws `DataError` for another month's document, a `minutes` array of 23, a column shorter than
  `stations`, and a non-numeric count.
- `parseIndex` throws for `{}` and for an empty `months`.
- `api.test.ts`: a 404 rejects with a `DataError` whose `status` is 404; a network error has
  `status` undefined.

`range.test.ts`, with `INDEX = { first: '2026-09-11', last: '2026-12-21', months: ['2026-09', '2026-10', '2026-11', '2026-12'], days: [] }`:

```ts
expect(presetRange('4w', INDEX)).toEqual({ from: '2026-11-24', to: '2026-12-21' });
expect(presetRange('3m', INDEX)).toEqual({ from: '2026-09-22', to: '2026-12-21' });
expect(presetRange('all', INDEX)).toEqual({ from: '2026-09-11', to: '2026-12-21' });
expect(presetRange('4w', { ...INDEX, first: '2026-12-10' }).from).toBe('2026-12-10');
expect(monthsIn({ from: '2026-11-24', to: '2026-12-21' }, INDEX)).toEqual(['2026-11', '2026-12']);
expect(withFrom({ from: '2026-10-01', to: '2026-10-05' }, '2026-10-09', INDEX)).toEqual({ from: '2026-10-09', to: '2026-10-09' });
expect(withTo({ from: '2026-10-05', to: '2026-10-09' }, '2026-10-01', INDEX)).toEqual({ from: '2026-10-01', to: '2026-10-01' });
expect(withFrom({ from: '2026-10-01', to: '2026-10-05' }, '2020-01-01', INDEX).from).toBe('2026-09-11');
```

  `selectDays` with `'off'` keeps a Saturday and a Wednesday typed `holiday`; `'weekday'` keeps
  neither. When two presets give the same range, `activePreset` returns the shorter one.

`metrics.test.ts`:
- `summarize([makeDay(a), makeDay(b)])`: 2 complete days, `pickupsPerDay` 2, `emptyShare` 0.25,
  `fullShare` 0, `addedPerDay` 18. Adding a day with 1,295 covered minutes changes only
  `partialDays`; 1,296 is complete. `summarize([])` and a selection with only a partial day give
  `null`. The earliest day wins a tie for busiest.
- `trend`: 92 days give `unit: 'day'` with one bar per calendar date, `pickups: null` for a date not
  in `days`, and `partial: true` with its real count for a partial day. 93 days give `'week'`; the
  bars start on Mondays, except that the first starts at `range.from`. A week averages its complete
  days only and is `null` without any.
- `hourly`: a Monday and a Saturday are kept apart; an hour with 44 minutes is left out of that
  hour's average and one with 45 counts, on a partial day too; an hour nobody covered is `null`; a
  group with no days is `null`.
- `rankings`: `busiest` is pickups plus returns per complete station-day; `empty` and `full` are
  summed polls over summed polls, not a mean of daily shares; a station-day with 258 of 287 steps is
  ignored and one with 259 counts; a station with complete station-days on 1 of 3 complete days is
  left out, on 2 of 4 kept; at most 8 entries; ties are ordered by id.
- `netByStation`: `morning` gives station 2 `+3` and station 1 `-2`; `afternoon` gives station 1
  `+1`; an event at 10:00 is in neither window; the same station-day rules as `rankings`.

- [ ] **Step 3: Run them.** `npm test`. Expected: the new tests FAIL.

- [ ] **Step 4: Implement.** `rankings` and `netByStation` share one helper that returns each
  station's complete station-days. `rankings` returns ids only; names are the UI's business.

- [ ] **Step 5: Run** `npm test && npm run typecheck`. Expected: PASS.

- [ ] **Step 6: Commit** `feat(frontend): add analytics data and calculations`.

---

### Task 6: Loading

**Files:**
- Create: `frontend/src/analytics/useAnalytics.ts`
- Modify: `frontend/scripts/fake-data.mjs`
- Test: `frontend/src/analytics/useAnalytics.test.ts`

**Interfaces:**
- Consumes: Task 5; `fetchMeta`.
- Produces:

```ts
export interface AnalyticsData {
  status: 'loading' | 'ready' | 'missing' | 'error';
  index: AnalyticsIndex | null;
  stations: Map<string, Station>; // from meta.json
  /** Every loaded day of the months in range, ascending; empty unless 'ready'. */
  days: AnalyticsDay[];
  retry: () => void;
}
/** `range` null = the default, 4 weeks. */
export function useAnalytics(baseUrl: string, range: DateRange | null): AnalyticsData;
```

- [ ] **Step 1: Write the failing tests**
- The default range requests `index.json`, `meta.json`, `2026-11.json` and `2026-12.json`, and no
  other month. (`mockFetch` keys on the last path segment. Extend it with a value that answers 404.)
- Widening the range requests only the missing months; narrowing it again requests nothing.
- Index 404 → `missing`. Index 500 → `error`. `meta.json` failure → `error`.
- One of two months fails → `error` and `days` is empty. After the route is fixed, `retry()` gives
  `ready` and re-requests only what failed.
- With deferred responses: ask for October, then for December, answer December and then October. The
  result is December's days with status `ready`.

- [ ] **Step 2: Run them.** Expected: FAIL.

- [ ] **Step 3: Implement.** Keep one promise per file for the session and forget failed ones, as
  `createLoader` does in `useTypical.ts`. Requests run in parallel.

- [ ] **Step 4: Extend `fake-data.mjs`** to write `analytics/index.json` and month files for the last
  120 days: commuter peaks on weekdays, a flat midday hump on weekends, one partial day, one absent
  day, and one station that is `null` for the first 60 days.

- [ ] **Step 5: Run** `npm test && npm run typecheck && npm run fake-data`. Expected: PASS, and the
  files exist under `frontend/public/dev-data/v1/analytics/`.

- [ ] **Step 6: Commit** `feat(frontend): load monthly analytics files`.

---

### Task 7: The page: filters, totals, charts, rankings

**Files:**
- Create: `frontend/src/analytics/{AnalyticsPage,Filters,TrendChart,HourChart,Rankings}.tsx`, `analytics.css`
- Test: `frontend/src/analytics/AnalyticsPage.test.tsx`

**Interfaces:**
- Consumes: Tasks 5 and 6; `titleCase`, `formatPercent`; `@visx/scale` and `@visx/shape` as in `DayChart.tsx`.
- Produces: `AnalyticsPage({ baseUrl, mapboxToken }: { baseUrl: string; mapboxToken: string })`,
  which renders `<main aria-label="Analytics">` with its `h1`, focusable by script (`tabIndex={-1}`).

- [ ] **Step 1: Write the failing tests** (mocked fetch, data from `testData.ts`)
- The sections `Totals`, `Pickups over time`, `Pickups by hour`, `Stations` and
  `How this is measured` are present, with every fixed string from the spec's copy list except the
  map's and the weather's.
- With one partial day in 28: `27 days, 24 Nov 2026 to 21 Dec 2026. 1 partial day left out.` With
  none, the second sentence is absent; one day reads `1 day`. The dates are those of the selected
  range.
- `4 weeks` and `All days` are pressed at first. `Weekdays` changes the totals and leaves one line
  in the hour chart. A date typed by hand leaves no preset pressed.
- The date fields have `min` and `max` from the index.
- An index 404 shows `Analytics isn't available yet.` and the `Map` link; a 500 shows
  `Couldn't load analytics.` and `Retry`, which recovers.
- Only a partial day selected: `No complete days in this selection.`, the filters stay usable, and
  neither `NaN` nor `Infinity` is in the document.
- Each trend bar has an accessible name such as `Mon 21 Dec: 1,996 pickups`, with `, partial data`
  added for a partial day; weekly bars read `Week of 14 Dec: 1,850 pickups a day`.
- A ranked station missing from `meta.json` reads `Station 99`.

- [ ] **Step 2: Run them.** Expected: FAIL.

- [ ] **Step 3: Implement.** Use the spec's content order and existing tokens and classes
  (`.segmented`, `.skeleton`, `.error`, `.muted`). The two charts use one y-axis from 0, with tick
  labels in HTML, so a stretched SVG doesn't distort text. The value under the pointer or the
  keyboard focus is shown in a line above the chart. The hour chart has a legend. Numbers use
  `toLocaleString('en-US')` and tabular figures. The filters stick to the top. On phones it is one
  column, with nothing scrolling sideways at 360 px.

- [ ] **Step 4: Run** `npm test && npm run typecheck`. Expected: PASS.

- [ ] **Step 5: Commit** `feat(frontend): add the analytics page`.

---

### Task 8: Net gain and loss map

**Files:**
- Create: `frontend/src/analytics/NetFlow.tsx`, `NetMap.tsx`
- Modify: `frontend/src/analytics/AnalyticsPage.tsx`, `analytics.css`
- Test: `frontend/src/analytics/{NetFlow,NetMap}.test.tsx`

**Interfaces:**
- Consumes: `netByStation`.
- Produces:
  - `NetFlow({ token, days, stations }: { token: string; days: AnalyticsDay[]; stations: Map<string, Station> })`:
    the section `Where bikes go`, with toggle, map and lists
  - `NetMap({ token, items }: { token: string; items: NetItem[] })`, where
    `NetItem = { station: Station; net: number }`
  - `netColor(net: number): string`

- [ ] **Step 1: Write the failing tests**
- `netColor(0.5)` is `#2563a8`, `netColor(-0.5)` is `#b4540a`, and `netColor(0.49)` is `#7b8a8f`.
- `NetFlow` (with `NetMap` mocked) starts on `Morning`; `Afternoon` swaps the figures; the lists hold
  at most five gains and five losses, signed and to one decimal (`+3.0`, `−2.0`), with no gain in the
  losses or the other way round; the spec's sentence under the map is there; a station missing from
  `meta.json` is not passed to the map but can be listed.
- `NetMap` (with `mapbox-gl` mocked as in `StationMap.test.tsx`): one map per mount; new items call
  `setData` and don't create another map; it is created with `cooperativeGestures: true`; a
  constructor that throws, or a 401, shows `Couldn't load the map.`; unmounting removes the map.

- [ ] **Step 2: Run them.** Expected: FAIL.

- [ ] **Step 3: Implement.** The same light style as `StationMap`, fitted once to the stations.
  Circle area is proportional to `|net|`, with a minimum radius that stays visible, and larger
  circles are drawn first. Hover or tap shows the station's name and signed value. A small legend
  names gain, loss and little change. Do not extend `StationMap`; it is built around availability
  and trips.

- [ ] **Step 4: Run** `npm test && npm run typecheck`. Expected: PASS.

- [ ] **Step 5: Commit** `feat(frontend): map morning and afternoon net flow`.

---

### Task 9: Weather on the page

**Files:**
- Create: `frontend/src/analytics/weather.ts`, `useWeather.ts`, `WeatherEffect.tsx`
- Modify: `frontend/src/analytics/{TrendChart,AnalyticsPage}.tsx`, `analytics.css`,
  `frontend/scripts/fake-data.mjs` (`weather/daily.json`, two days shorter than the bike data)
- Test: `frontend/src/analytics/weather.test.ts`, `AnalyticsPage.test.tsx`

**Interfaces:**
- Consumes: `AnalyticsIndex.days`, `TrendBar`, `isComplete`'s 1,296-minute rule.
- Produces:

```ts
export interface WeatherDay { date: string; rain: number | null; temp: number | null }
export function parseWeather(x: unknown): WeatherDay[];
export function useWeather(baseUrl: string): { status: 'loading' | 'ready' | 'unavailable'; days: WeatherDay[] };
/** One entry per trend bar; a week averages the days in `days` that count for that bar. */
export function weatherForBars(bars: TrendBar[], days: AnalyticsDay[], weather: WeatherDay[]): { rain: number | null; temp: number | null }[];
export interface EffectGroup { label: string; days: number; median: number | null; middle: [number, number] | null; fewDays: boolean }
export function weatherEffect(index: IndexDay[], weather: WeatherDay[]): { rain: EffectGroup[]; temp: EffectGroup[] };
```

  Constants: `DRY_MM = 0.2`, `RAIN_EDGES = [0.2, 2, 10]`, `TEMP_STEP_C = 2`, `REFERENCE_DAYS = 14`,
  `MIN_REFERENCE = 5`, `MIN_GROUP = 5`, `FEW_DAYS = 10`.
  Labels: `Dry (under 0.2 mm)`, `0.2–2 mm`, `2–10 mm`, `10 mm or more`; `2 °C or more colder`,
  `Within 2 °C`, `2 °C or more warmer`.

- [ ] **Step 1: Write the failing tests**

`weather.test.ts`, on ten dry weekdays of 1,000 daytime pickups at 10 °C plus the days named:
- Five weekdays with 5 mm and 800 pickups: the `2–10 mm` group has `days: 5`, `median: -0.2`,
  `middle: [-0.2, -0.2]`, `fewDays: true`. With only four, `median` and `middle` are `null` and
  `days` is 4. Ten such days give `fewDays: false`.
- 0.2, 2 and 10 mm fall in the groups they start; 0.19 is dry.
- Left out: weekends, a `holiday`, a `reduced` day, a day with 1,295 minutes, unknown rain, unknown
  temperature, and a day with only four dry reference days within 14 days. A dry day 15 days away is
  not a reference, and a day is never its own reference.
- Temperature groups use dry days only; exactly 2 °C colder counts as colder, and 2 °C warmer as warmer.
- `weatherForBars`: a day without weather gives nulls; a week averages only its complete days with
  known values; unknown rain is never 0.
- `parseWeather` throws `DataError` on another shape.

`AnalyticsPage.test.tsx`:
- The section `Weather and usage` shows each group's day count, `too few to say` without any `%`
  below 5 days, and `few days` from 5 to 9; the spec's note and the `Vir: ARSO` link are present.
- Switching to `4 weeks`, `Weekends & holidays` leaves its figures unchanged.
- A trend bar's readout includes `3.4 mm rain, 8 °C`, or `weather unknown`.
- `Weather is known up to 19 Dec 2026.` appears when weather ends before the range, and not otherwise.
- With `weather/daily.json` failing or 404: `Weather isn't available right now.`, while totals, the
  trend, the rankings and the map lists still render.

- [ ] **Step 2: Run them.** Expected: FAIL.

- [ ] **Step 3: Implement.** The strips share the trend's x-scale and hover position but have their
  own labelled scales. Percentiles use linear interpolation. Show groups as rows of text with a small
  bar around a zero line, not as a chart that hides the counts. The comparison never waits for
  month files.

- [ ] **Step 4: Run** `npm test && npm run typecheck`. Expected: PASS.

- [ ] **Step 5: Check the real figures** with a throwaway script outside the repo: `weatherEffect`
  over the local summaries (Task 3) and weather (Task 4) up to 18 December must give the spec's
  "Weather" table (52, 2, 8, 7 days; 0, too few, −21, −54 %; 7, 32, 13 days; −4, 0, +6 %).

- [ ] **Step 6: Commit** `feat(frontend): show weather on the analytics page`.

---

### Task 10: Navigation, docs and a real look

**Files:**
- Create: `frontend/src/Root.tsx`
- Modify: `frontend/src/main.tsx`, `frontend/src/App.tsx`, `frontend/src/controls/Icon.tsx` (a
  `chart` icon), `frontend/src/controls/InfoButton.tsx` (one sentence on Analytics),
  `frontend/src/styles.css`, `README.md`, `PRODUCT.md`, `DESIGN.md`
- Test: `frontend/src/Root.test.tsx`, `frontend/src/App.test.tsx`

**Interfaces:**
- Consumes: `AnalyticsPage`.
- Produces: `Root` with the same props as `App`; `App` gains `active?: boolean`, default `true`.

- [ ] **Step 1: Write the failing tests** (`StationMap` and `NetMap` mocked; reset
  `location.hash` after each test)
- With no hash the map app shows and `analytics/index.json` is not requested. With `#analytics` at
  load, the analytics page shows and the map stub is not mounted. An unknown hash shows the map.
- The `Analytics` link opens the page and focuses its `h1`; `Map` goes back and focuses the
  `Analytics` link. `document.title` is `Analytics – BicikeLJ`, then the original again.
- Select a station, go to Analytics and back: it is still selected and the map stub was mounted
  once. While Analytics shows, the map app is not visible and is `inert`.
- In Live view with fake timers: after switching to Analytics, 60 s pass without a request to the
  live feed; returning requests it.
- On mobile the `Analytics` link is hidden while the trip card is open.

- [ ] **Step 2: Run them.** Expected: FAIL.

- [ ] **Step 3: Implement.** `Root` listens to `hashchange`, so Back and Forward work. It mounts
  `App` on its first visit and keeps it. Hide it with `visibility: hidden` plus `inert`, not
  `display: none`, so the map keeps its size. `App` passes `active && (showLive || tripWanted)` to
  `useLive`. The links are plain anchors (`#analytics` and `#`). The `Analytics` link sits left of
  the About button and must clear the `Where to?` pill at 320 px.

- [ ] **Step 4: Run** `npm test && npm run typecheck`, then
  `VITE_MAPBOX_TOKEN=pk.x VITE_DATA_BASE_URL=https://example.invalid/ npm run build`. Expected: all
  pass.

- [ ] **Step 5: Look at it.** Run with fake data (README, "Frontend") at 1440, 640 and 360 px wide.
  Check: no sideways scrolling or colliding labels; the page scrolls past the map with one finger;
  tab order and focus; each filter; reduced motion. Then point `VITE_DATA_BASE_URL` at a local copy
  of the summaries built in Task 3 and check that the default view for 24 Nov – 21 Dec reads 27 days,
  1 partial, 1,996 pickups a day. Fix what you find.

- [ ] **Step 6: Update the docs.** README: a paragraph under "Frontend". PRODUCT.md: an Analytics
  entry under Capabilities. DESIGN.md: the two colour pairs and what each is for.

- [ ] **Step 7: Commit** `feat(frontend): link the analytics page from the map`.
