# BicikeLJ Analytics Page — Design

Date: 2026-12-22
Status: Draft, awaiting review

Choices marked **[call]** were made while writing this spec. The user has not seen them yet.

## Intent

The site answers "will there be a bike?". The recorded history can also answer "how does the
system behave?": how much it is used, when, which stations run dry, and where bikes pile up in the
morning. The user asked for an analytics page like the one in their `activity-atlas` project: one
scrolling page of figures that follow a shared filter.

## Goals

- Totals and the trend over time.
- Pickups by hour of day, weekdays against weekends.
- Busiest stations, and the stations most often empty and most often full.
- Morning and afternoon net gain or loss of bikes per station, on a map.
- Rain and temperature beside the trend, and how usage changes with them (decided by the user on
  2026-12-22), from past weather that we save ourselves.
- A date range and a weekday/weekend filter that apply to the whole page, except the weather
  comparison.
- Honest wording: the figures are estimates from 5-minute counts.
- Works equally well on phone and desktop.

## Non-goals (v1)

- Estimated trips, routes or origin-destination arrows. The data has no trips, and the user
  questioned the arrows.
- A per-station analytics page, clicking through from a ranking to the map, year-on-year
  comparison, forecasts, export, or filters saved in the URL.
- Confidence levels for restocking (see "Restocking").

## Approaches

| | How | Verdict |
|---|---|---|
| A | The nightly job publishes one finished `analytics.json` | Simplest, but no filtering |
| **B** | **The nightly job publishes small per-day, per-station summaries; the browser adds them up** | **Picked by the user**: any date range and weekday/weekend, for little data |
| C | The browser computes everything from the raw history files | No backend work, but 13–17 KB gzipped and one request per day, plus the restocking logic in the browser |

## Constraints

- No API server. Static JSON on the public blob container, and a static site on GitHub Pages that
  rebuilds only on push.
- The nightly job has 0.5 CPU, 1 GiB and 900 s, and read-only access to the raw account.
- Saved weather and bike summaries never share a file, so a failed weather fetch can't damage or
  delay either.
- Changes to `typical/v1/` are additive. No infra change and no new dependency is needed.
- Existing stack and design tokens (`DESIGN.md`), 44 px tap targets, `prefers-reduced-motion`.

## What the data looks like

Measured on the 102 published history files (2026-09-11 to 2026-12-21, 88 stations).

| Format | Raw | Gzipped |
|---|---|---|
| **Monthly files, pickups and returns per hour (picked)** | 1,067 KB, 10.5 KB/day | **214 KB, 2.1 KB/day**; October, the largest: 324 KB raw, 71 KB gzipped |
| Monthly files, daily totals plus fixed morning/afternoon columns | 332 KB | 84 KB |
| Everything in one file | 1,067 KB | 213 KB |
| One file per day | same | 257 KB in 102 requests |

**[call]** Monthly files with hourly values. The default four weeks need one or two files (at most
about 140 KB). The hourly format costs 2.5 times the slim one, but the hours that count as
"morning" stay a frontend choice and need no rebuild. A single file would be downloaded again in
full every day and grow without limit. A full year is estimated at 0.8 MB gzipped, fetched only
when someone picks "All".

Other findings used below:

- Three days are partial: 2026-09-11 (first day, 153 minutes), 2026-09-29 and 2026-12-19 (outages,
  about 1,261 and 1,233 minutes). Every other day has at least 1,368 of 1,440 minutes.
- Weekday net flows peak at 6–10 and 14–18.
- An average complete weekday has about 3,140 pickups, a weekend day or holiday about 2,035.
- Ignoring the poll interval that crosses midnight loses about 4 pickups a day.

## Metric definitions

All times are `Europe/Ljubljana`. Input: one published history file (`history/YYYY-MM-DD.json`),
where a null reading already means "nothing usable" (missing, not renting, or a dead sensor).

- **Interval**: two consecutive polls of the same local day, at most 600 s apart. It belongs to the
  local hour in which it starts. Longer gaps are not intervals. The one crossing midnight is
  dropped, so that a day's summary depends only on that day's file **[call]**.
- **Step**: a station's change in bikes over an interval, when both readings are non-null. An
  interval with a null on either side has no step.
- **Likely restocking**: see below. Its steps are left out of pickups and returns.
- **Pickups / returns**: the sum of the remaining negative steps (as a positive number) and of the
  remaining positive steps. A pickup and a return inside the same interval cancel out, so both are
  lower bounds.
- **Time empty / full**: of the usable polls from 06:00 up to 22:00 **[call: daytime only, when it
  matters to riders]**, the share with 0 bikes / 0 free docks. Stored as poll counts, so days add up
  correctly.
- **Complete day**: at least 1,296 minutes (90 % of 24 h) covered by intervals. The 23-hour day in
  March still passes. Only complete days enter totals, averages, rankings and the map.
- **Complete station-day**: a complete day on which the station has steps for at least 90 % of that
  day's intervals.
- **Covered hour**: at least 45 covered minutes. The hourly chart averages over covered hours, so a
  partial day still contributes its good hours. On the 25-hour day in October the 2 AM hour counts
  twice as long; this is accepted. The missing 2 AM hour in March is simply not covered.
- **Weekend**: Saturday, Sunday or a Slovenian public holiday. The backend publishes the day type
  from `daytypes.day_type`. Christmas-week and bridge days stay weekdays, unlike in the typical
  profiles, so that the filter means what its label says **[call]**.

### Restocking

There is no ground truth. A rush-hour crowd can look like a van.

- A *window* is one to three consecutive steps of one station, spanning at most 1,000 s (15 minutes
  plus polling jitter), whose sum is 8 bikes or more in either direction.
- Only *minimal* windows count, meaning those that contain no shorter window.
- In each, the steps with the same sign as the window's sum are restocking. So `+1, +8` marks only
  the 8, and `+5, -1, +5` marks both fives while the `-1` stays a pickup.

On the recorded history this marks 32 events a day: about 156 bikes added and 165 removed per
complete day. Without the rule, pickups would be 5.9 % higher (295,082 against 278,754 over the 99
complete days).

**[call]** The raised-confidence signals (against the usual direction, an opposite jump elsewhere
within an hour, started nearly full or empty) are left out. They would not change any figure on the
page. The matching signal is also weak: 81 % of removals were followed by an addition elsewhere,
against 61 % for a next-day control.

### Faults

Long empty or full streaks can be faults or closures, and the data can't tell them apart. Only 5
station-days in 102 days had one unchanged reading all day that was empty or full. Nothing is
excluded for it; the page says so **[call]**.

### Weather

- **Weather hour**: rain is the sum of the half-hourly amounts that fell in that local hour, and
  temperature the mean of its 10-minute readings. An hour is null if any expected rain value (or
  more than two of six temperatures) is missing. In October the repeated 2 AM hour covers both
  hours; in March 2 AM is null.
- **Daytime rain / temperature of a day**: 06:00–22:00, the total and the mean. Rain is null unless
  all 16 hours are known; temperature is null with fewer than 14. An unknown is never shown as 0.
- **Comparison days**: complete weekdays with known rain and temperature, leaving out holidays,
  Christmas week and bridge days (`daytypes.special_day`), when demand is low for other reasons.
- **Reference of a day**: the other *dry* comparison days (daytime rain under 0.2 mm) within 14 days
  either side. A day needs at least 5; otherwise it is left out. **[call]**
- **Usage change**: daytime pickups divided by the reference days' median, minus 1. This removes most
  of the slow seasonal decline that would otherwise pass for a weather effect.
- **Rain groups**: under 0.2 mm, 0.2–2, 2–10, 10 mm or more.
- **Rain figure**: the median usage change, shown as rides out of ten usual ones, with the number of
  days. **Fewer than 5 days: no figure**, only `Not enough days yet`.
- **Rain chart**: one dot per day with a reference, rides out of ten against daytime rain. Days under
  0.2 mm have their own stretch at the left, labelled `Dry`, where the place across means nothing; past
  it rain is on a square-root scale. Reading a dot gives the date, rain, pickups and the dry-day figure
  it is compared with.
- **Dot charts**: a day's figures show only in a box beside its dot (pointer, finger or keyboard);
  there is no readout sentence above the chart. Both axes have a title. **[call]**
- **Temperature**: one dot per dry comparison day, daytime pickups against daytime temperature, not
  compared with neighbouring days, so it shows the whole season. A line joins the median day of each
  band (under 4, 4–8, 8–12, 12–16, 16 °C or more) that has at least 5 days. The warmest band joins
  only from 20 days: until then it is mostly late September, and the line would show a drop the data
  can't support. **[call]**

With this spec's pickup definition, on 69 weekdays to 18 December:

| Group | Days | Median | Middle half |
|---|---|---|---|
| Under 0.2 mm (baseline) | 52 | 0 % | −3 to +6 % |
| 0.2–2 mm | 2 | not shown (−10 %) | |
| 2–10 mm | 8 | −21 % | −29 to −16 % |
| 10 mm or more | 7 | −54 % | −63 to −44 % |

This agrees with the earlier exploration. The history covers one autumn only, so it says nothing
about summer heat.

## Data contract

All files are gzipped JSON under `typical/v1/`, with the same headers as the rest (`max-age=3600`).

`analytics/index.json`:

```json
{
  "first": "2026-09-11", "last": "2026-12-21", "months": ["2026-09", "2026-10", "2026-11", "2026-12"],
  "days": [{"date": "2026-09-14", "day_type": "mon", "reduced": false, "minutes": 1426, "daytime_pickups": 3257}]
}
```

`days` has one small row per summarised day (under 1 KB gzipped for 102 days). It lets the weather
comparison cover the whole history without loading every month. `minutes` is the day's total
coverage, `daytime_pickups` the system's pickups from 06:00 to 22:00, and `reduced` marks Christmas
week and bridge days.

`analytics/YYYY-MM.json` (values shortened):

```json
{
  "month": "2026-12",
  "stations": ["1", "2"],
  "days": [{
    "date": "2026-12-01",
    "day_type": "tue",
    "reduced": false,
    "intervals": 287,
    "minutes": [60, 59, "… 24 values"],
    "pickups": [["24 values"], null],
    "returns": [["24 values"], null],
    "added": [9, null],
    "removed": [0, null],
    "steps": [287, null],
    "polls": [192, null],
    "empty": [12, null],
    "full": [0, null]
  }]
}
```

- `stations` is the sorted union of the station ids in the month. The per-station columns run
  parallel to it. `null` means the station is not in that day's history file.
- `intervals` and `minutes` describe the day's polling, not a station. `minutes` is per local hour,
  rounded.
- `added` / `removed` are restocked bikes per day. `polls`, `empty` and `full` cover 06:00–22:00.
- Days are ascending. A day with no history file is absent.
- Station names and coordinates come from `meta.json`. A station missing there still counts in the
  totals, is ranked as `Station {id}`, and is not on the map.

`weather/YYYY-MM.json`, the saved archive (the page does not load it):

```json
{"month": "2026-12", "source": "ARSO", "station": "Ljubljana Bežigrad",
 "days": [{"date": "2026-12-18", "rain": ["24 values, mm or null"], "temp": ["24 values, °C or null"]}]}
```

`weather/daily.json`, everything the page needs:

```json
{"source": "ARSO", "station": "Ljubljana Bežigrad",
 "days": [{"date": "2026-12-18", "rain": 5.3, "temp": 9.0}]}
```

`rain` and `temp` are the daytime figures or null. Measured for 2026-09-11 to 2026-12-21: the four
monthly files are 25 KB raw and 5.2 KB gzipped together; `daily.json` is 4.6 KB raw, 0.7 KB gzipped.

## Weather source

ARSO's archive, station Ljubljana Bežigrad (id 1828). Its terms allow reuse with the credit
`Vir: ARSO`. Open-Meteo was measured as much less accurate for rain, so it is not a fallback.
Checked with real requests on 2026-12-22:

- `https://meteo.arso.gov.si/webmet/archive/data.xml?lang=en&vars=2,26&group=halfhourlyData0&type=halfhourly&id=1828&d1=YYYY-MM-DD&d2=YYYY-MM-DD`
  needs no key and answers a month in about 2 s (117 KB). It works with `httpx` and its default
  certificates.
- The body is XML around a JavaScript object, **not JSON**: `points:{_1828:{_119370660:{p0:"8.3", p1:"0.1"}, …}}`.
  A key is minutes since 1800-01-01 00:00. `p0` is variable 2 (temperature, °C, every 10 minutes)
  and `p1` is variable 26 (rain, mm, every 30 minutes). A missing value is an absent field, an empty
  `{}` row, or `"/"`. A future date or an unknown station also answers 200, with only empty rows.
- **Times are CET (UTC+1) all year**, with no summer time. Temperatures match Open-Meteo's best at
  that offset, in summer and in winter time.
- **A rain value covers the 30 minutes up to its label.** Summed that way, the values match ARSO's
  own 24-hour totals at 7 a.m. to 0.02–0.04 mm on average over 96 days; the opposite reading misses
  by up to 2.2 mm.
- No value was missing from 11 September to 20 December.
- **It is late.** At 14:00 on 22 December, temperature ended at 00:00 and rain at 07:00 on the 21st.
  So the nightly job usually can't get yesterday, and a day may arrive in pieces.

The endpoint is undocumented and may change or disappear. What has been saved stays.

### Saving

- **Nightly**, last, after all the bike steps: one request for the last 35 days up to yesterday.
  That covers late data, a long outage and later corrections with no state to track. **[call]**
- Results are merged by date and hour into every month they touch, so at the start of a month the
  end of the previous one still gets completed. A new value replaces an old one; **a null never
  replaces a value**. If a saved file can't be read (other than not existing), nothing is written.
- `daily.json` is rebuilt from the monthly files, last.
- A response that isn't the expected shape, or has no value at all, writes nothing.
- **A weather failure is logged (`"ok": false`) but does not fail the job [call]**: failing would
  repeat the whole job and send alerts for someone else's outage. Its cost is that nobody is
  emailed, so the page shows how far the weather reaches.
- **Backfill**: `python -m bicikelj_log.backfill_weather [--from YYYY-MM-DD] [--to YYYY-MM-DD]`,
  one request per month, default 2026-09-11 to yesterday. Safe to repeat.

**If ARSO can't be reached from Azure** (not tested): bike data and the page are unaffected, and the
nightly log line shows the error. The backfill command run from any other machine does the same job;
within 35 days of the last run nothing is lost, and later only if ARSO drops old data. Running it on
a schedule elsewhere (for example GitHub Actions) would need a storage role for that identity. That
is left out until the first nightly run shows whether it is needed.

## Backend

- A new module, `analytics.py`, turns history documents into summaries. It reads the **published
  history files**, not the raw logs **[call]**. The same code then serves the nightly job and the
  backfill, and the backfill needs no role on the raw account.
- **Nightly**: a third independent step after the profiles and yesterday's history, before weather. It rebuilds the
  whole month that contains yesterday (at most 31 small files), then the index. Rebuilding rather
  than appending makes a retry harmless and picks up days added to that month later. Summarising
  all 102 days took 2.3 s on a laptop, so one month fits the job comfortably.
- A failure in one step does not stop the others, and any failure except weather's fails the job
  (existing alert).
- The index is written last and built by reading every published month.
- **Backfill**: `python -m bicikelj_log.backfill_analytics [--from YYYY-MM] [--to YYYY-MM]
  [--dry-run]` rebuilds every month that has history files. It always overwrites, so it is also the
  way to apply a changed definition. After a `backfill_history` run for an older month, run it too.

## The page

### Navigation

**[call]** The address is `https://bicikelj.jakas.si/#analytics`. A hash needs no router and no
GitHub Pages workaround, and Back works.

- An `Analytics` link sits beside the About button, at the top right of the map, on both layouts.
  On phones it hides with that button while the trip card is open.
- The analytics header has a `Map` link back.
- The map app stays mounted but hidden while Analytics is open, so the chosen time, station and trip
  survive, and Mapbox is not loaded (and billed) again. Opening `#analytics` directly does not mount
  the map app until the reader goes to it.
- While hidden, the app must not poll the live feed.

### Content, top to bottom

1. **Header**, slate-pine as the sidebar's: `Map` link and the title `Analytics`.
2. **Filters**, sticky: `4 weeks` / `3 months` / `All`, two date fields, and `All days` /
   `Weekdays` / `Weekends & holidays`. The default is 4 weeks and all days. Presets end on
   the last published day. (4 weeks = 28 days, 3 months = 91 days.)
3. **What is counted**, one line: `27 days, 24 Nov 2026 to 21 Dec 2026. 1 partial day left out.`
4. **Totals**: pickups per day, busiest day, time empty, time full, and bikes added by likely
   restocking per day. Empty and full are system-wide shares.
5. **Pickups over time**: one bar per day up to 92 days, longer ranges as weekly averages (weeks
   start on Monday). A partial day is drawn faint and labelled partial. A weekly average uses only
   complete days. Under the bars, on the same dates, are two thin strips: daytime rain (bars) and
   daytime temperature (line). They have their own small scales, never a second axis on the pickups
   chart. Weekly points average the days that count for that week. Unknown weather is a gap.
6. **Pickups by hour**: average per hour, one line for weekdays and one for weekends & holidays.
   With a day filter on, only that line.
7. **Stations**: three rankings of 8 each: busiest (pickups plus returns per day), most often empty,
   most often full. A station needs complete station-days on at least half of the counted days.
8. **Where bikes go**: `Morning` (6–10) / `Afternoon` (14–18), a map with one circle per station
   (area by size of the net change per day, colour by direction), and the five largest gains and
   losses as text. Net = returns − pickups, over complete station-days, with the same
   half-the-days rule. It follows the page filter **[call]**.
9. **Weather and usage**: the rain groups as rows of ten blocks with the rain chart, and the temperature chart. **It
   does not follow the page filter [call]**: four weeks hold too few rainy days to compare, so it
   always uses all recorded weekdays and says so.
10. **How this is measured**: the notes below.

### Copy the page must carry

- Under Totals: `Counts are read every 5 minutes, so a bike taken and another returned in between
  cancel out. Real use is higher.`
- Under Stations: `Between 6:00 and 22:00. A closed station or a faulty sensor can also look empty
  or full.`
- Under the map: `Returns minus pickups. The data has no trips, so this shows where bikes gather,
  not the routes they took.`
- In the notes: `Likely restocking is a guess: 8 or more bikes appearing or leaving within about 15
  minutes. It is left out of pickups and returns. A large group can be mistaken for a van, and
  small deliveries are missed.`

- Beside the trend: `Rain and temperature from 6:00 to 22:00.` and, when weather ends before the
  selected range does, `Weather is known up to 20 Dec 2026.`
- Under Weather and usage: `Pickups from 6:00 to 22:00 on all recorded weekdays, whatever the filter
  above. No holidays, Christmas week or bridge days. This shows what happened, not proof that the
  weather caused it.` Under the rain rows: `Usual means a dry day at that time of year: the middle dry
  weekday within two weeks of the date.` Under the temperature chart: `Daylight changes with the season
  too, so not all of the difference is the temperature.`
- Wherever weather is shown: `Vir: ARSO`, linked to `https://meteo.arso.gov.si/`, with
  `Ljubljana Bežigrad`.

### Colours

Validated with the dataviz palette script on white: all checks pass for both pairs. The
availability palette stays reserved for availability.

- Hours: weekdays `#0f7a5a` (`--accent`), weekends & holidays `#7a4fb5`.
- Rain `#2563a8`, temperature `#4e6167` (`--muted`). They are in separate, labelled strips.
- Net change: gain `#2563a8`, loss `#b4540a`, less than 0.5 bikes a day either way `#7b8a8f`.

Signs and labels always accompany colour.

### States

| Situation | Page |
|---|---|
| `analytics/index.json` answers 404 (before the backfill) | `Analytics isn't available yet.`; the `Map` link works |
| Any other failure, including a month file | `Couldn't load analytics.` with `Retry`; never figures from half the months |
| Loading | Skeleton |
| No complete day in the selection | `No complete days in this selection.`, instead of zeros |
| Weather is missing or fails to load | `Weather isn't available right now.` in place of the strips and the comparison; everything else works |
| Mapbox fails | A message in the map's place; the lists of gains and losses still show |
| The nightly job has stopped | The "What is counted" line shows the last day, and presets end there |

If the 404 arrives without CORS headers, the browser reports a network error and the reader sees the
second row instead. That is acceptable, because the rollout publishes data first.

## Rollout

1. Merge the backend. The new image is used by the next nightly run (the job runs `:latest`), which
   creates the current month.
2. Run `backfill_analytics` and `backfill_weather` once from a laptop. Both need Storage Blob Data
   Contributor on the public account.
3. After the next nightly run, check its weather log line. This is the first test of ARSO from Azure.
4. Merge the frontend.

So the work ships as two pull requests. If they land in the other order, the page shows its "not
available yet" state.

## Testing

- **Backend**: unit tests for each definition on tiny hand-made days, both DST days, publishing with
  a fake store, and one Azurite round trip. ARSO is never called from tests; a small recorded
  excerpt stands in.
- **Frontend**: unit tests for parsing, ranges and every aggregate; component tests with mocked
  fetch and a mocked Mapbox, on desktop and mobile.
- **Reference figures** from an independent prototype over the published files:

| Range | Days (complete) | Pickups | Returns | Added | Removed |
|---|---|---|---|---|---|
| October 2026, all days | 31 (31) | 108,073 | 108,765 | 6,084 | 6,913 |
| Whole history, all days | 102 (99) | 284,296 | 284,948 | 15,688 | 16,608 |
| 24 Nov – 21 Dec, all days | 28 (27) | 54,965 | 54,907 | 3,067 | 2,988 |

  In the last range the 27 complete days have 53,897 pickups, so the page shows 1,996 a day.

The weather reference figures are in the table under "Weather".

## Left to the builder

- Spacing, type sizes and card layout within `DESIGN.md`; one column on phones.
- How a chart shows the value under the pointer, as long as it also works by keyboard and touch.
- Circle size range on the map.
- Internal helpers and file-private names.
