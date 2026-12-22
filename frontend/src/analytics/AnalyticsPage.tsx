// The Analytics page: one scrolling page of figures that follow a shared date and weekday filter.

import { useMemo, useState } from 'react';
import { Icon } from '../controls/Icon';
import { formatPercent } from '../data/stations';
import type { Station } from '../data/types';
import type { AnalyticsDay } from './data';
import { Filters } from './Filters';
import { formatCount, formatDate, formatDay } from './format';
import { HourChart } from './HourChart';
import { hourly, isComplete, rankings, summarize, trend, type Summary } from './metrics';
import { NetFlow } from './NetFlow';
import { presetRange, selectDays, type DateRange, type DayFilter } from './range';
import { Rankings } from './Rankings';
import { Section } from './Section';
import { TrendChart } from './TrendChart';
import { useAnalytics } from './useAnalytics';
import { useWeather, type WeatherData } from './useWeather';
import { weatherForBars } from './weather';
import { WeatherCredit, WeatherEffect, WeatherUnavailable } from './WeatherEffect';
import './analytics.css';

function countedLine(summary: Summary | null, range: DateRange): string {
  const days = summary?.completeDays ?? 0;
  const partial = summary?.partialDays ?? 0;
  const line = `${days} ${days === 1 ? 'day' : 'days'}, ${formatDate(range.from)} to ${formatDate(range.to)}.`;
  return partial ? `${line} ${partial} partial ${partial === 1 ? 'day' : 'days'} left out.` : line;
}

function Totals({ summary }: { summary: Summary }) {
  const figures = [
    ['Pickups per day', formatCount(summary.pickupsPerDay)],
    ['Busiest day', formatDay(summary.busiest.date), `${formatCount(summary.busiest.pickups)} pickups`],
    ['Time stations were empty', formatPercent(summary.emptyShare)],
    ['Time stations were full', formatPercent(summary.fullShare)],
    ['Bikes added by likely restocking, per day', formatCount(summary.addedPerDay)],
  ];
  return (
    <Section title="Totals">
      <dl className="a-totals">
        {figures.map(([label, value, detail]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              {value}
              {detail && <small>{detail}</small>}
            </dd>
          </div>
        ))}
      </dl>
      <p className="a-foot">
        Counts are read every 5 minutes, so a bike taken and another returned in between cancel out. Real use is higher.
      </p>
    </Section>
  );
}

interface FiguresProps {
  days: AnalyticsDay[];
  range: DateRange;
  filter: DayFilter;
  stations: Map<string, Station>;
  token: string;
  weather: WeatherData;
}

function Figures({ days, range, filter, stations, token, weather }: FiguresProps) {
  const selected = useMemo(() => selectDays(days, range, filter), [days, range.from, range.to, filter]);
  const summary = useMemo(() => summarize(selected), [selected]);
  const recorded = useMemo(() => new Set(days.map((d) => d.date)), [days]);
  if (!summary) return null;
  const { unit, bars } = trend(selected, range);
  const hours = hourly(selected);
  const barWeather = weather.status === 'ready' ? weatherForBars(bars, selected, weather.days) : null;
  const known = weather.days.filter((d) => d.rain !== null || d.temp !== null);
  const knownTo = known[known.length - 1]?.date;
  return (
    <>
      <p className="a-counted">{countedLine(summary, range)}</p>
      <Totals summary={summary} />
      <Section title="Pickups over time">
        {unit === 'week' && <p className="a-sub">Weekly averages of complete days.</p>}
        <TrendChart unit={unit} bars={bars} recorded={recorded} weather={barWeather} />
        {barWeather && (
          <>
            <p className="a-foot">
              Rain and temperature from 6:00 to 22:00.
              {knownTo && knownTo < range.to && ` Weather is known up to ${formatDate(knownTo)}.`}
            </p>
            <WeatherCredit />
          </>
        )}
        {weather.status === 'unavailable' && <WeatherUnavailable />}
      </Section>
      <Section title="Pickups by hour">
        <p className="a-sub">Pickups in an average hour.</p>
        <HourChart weekday={hours.weekday} off={hours.off} />
      </Section>
      <Section title="Stations">
        <Rankings rankings={rankings(selected)} stations={stations} />
        <p className="a-foot">Between 6:00 and 22:00. A closed station or a faulty sensor can also look empty or full.</p>
      </Section>
      <NetFlow token={token} days={selected} stations={stations} />
    </>
  );
}

function Notes() {
  return (
    <Section title="How this is measured" plain>
      <ul className="a-notes">
        <li>Station counts are recorded every 5 minutes. A fall between two counts is read as pickups, a rise as returns.</li>
        <li>
          Likely restocking is a guess: 8 or more bikes appearing or leaving within about 15 minutes. It is left out of
          pickups and returns. A large group can be mistaken for a van, and small deliveries are missed.
        </li>
        <li>Days with less than 90 % of their time recorded are left out of totals, averages and rankings.</li>
        <li>A station is ranked when it was recorded well on at least half of the counted days.</li>
        <li>Weekends & holidays means Saturdays, Sundays and Slovenian public holidays.</li>
        <li>All times are Ljubljana time.</li>
      </ul>
    </Section>
  );
}

/** What the figures on screen were made from. */
interface Shown {
  days: AnalyticsDay[];
  range: DateRange;
  filter: DayFilter;
}

/** The shape of the page while nothing has arrived yet. */
function Skeleton() {
  return (
    <div role="status" aria-label="Loading analytics" className="a-figures">
      <div className="skeleton a-skeleton-line" />
      <div className="skeleton a-skeleton" />
      <div className="skeleton a-skeleton a-skeleton-chart" />
    </div>
  );
}

export function AnalyticsPage({ baseUrl, mapboxToken }: { baseUrl: string; mapboxToken: string }) {
  const [picked, setPicked] = useState<DateRange | null>(null);
  const [filter, setFilter] = useState<DayFilter>('all');
  const { status, index, stations, days, retry } = useAnalytics(baseUrl, picked);
  const weather = useWeather(baseUrl);
  const range = picked ?? (index ? presetRange('4w', index) : null);
  const countable = useMemo(
    () => status === 'ready' && !!range && selectDays(days, range, filter).some(isComplete),
    [status, days, range?.from, range?.to, filter],
  );
  // The last selection that had figures stays on screen, dimmed, while the next one loads, and stays
  // mounted while there is nothing to show. So the page doesn't jump, the choices inside it survive, and
  // the map isn't loaded (and billed) again.
  const [last, setLast] = useState<Shown | null>(null);
  const current = countable && range ? { days, range, filter } : null;
  if (
    current &&
    (last?.days !== days || last.filter !== filter || last.range.from !== current.range.from || last.range.to !== current.range.to)
  ) {
    setLast(current);
  }
  const view = current ?? last;
  const loading = status === 'loading';
  const showing = view !== null && (countable || loading);
  return (
    <main className="analytics" aria-label="Analytics">
      <header className="a-head">
        <div className="a-wrap">
          <a href="#">
            <Icon name="back" size={18} />
            Map
          </a>
          <h1 tabIndex={-1}>Analytics</h1>
        </div>
      </header>
      {index && range ? (
        <Filters index={index} range={range} filter={filter} busy={loading} onRange={setPicked} onFilter={setFilter} />
      ) : (
        // Holds the filter bar's place, so the page doesn't jump when the index arrives.
        loading && <div className="a-filters a-filters-empty" aria-hidden="true" />
      )}
      <div className="a-wrap a-body">
        {status === 'missing' && (
          <div className="a-card a-state">
            <p>Analytics isn&apos;t available yet.</p>
          </div>
        )}
        {status === 'error' && (
          <div className="a-card a-state error" role="alert">
            <Icon name="alert" size={24} />
            <p>Couldn&apos;t load analytics.</p>
            <button type="button" onClick={retry}>
              Retry
            </button>
          </div>
        )}
        {status === 'ready' && !countable && (
          <div className="a-card a-state">
            <p>No complete days in this selection.</p>
          </div>
        )}
        {loading && !view && <Skeleton />}
        {loading && view && <span role="status" aria-label="Loading analytics" className="visually-hidden" />}
        {view && (
          <div className={loading ? 'a-figures a-stale' : 'a-figures'} hidden={!showing} aria-busy={loading}>
            <Figures
              days={view.days}
              range={view.range}
              filter={view.filter}
              stations={stations}
              token={mapboxToken}
              weather={weather}
            />
          </div>
        )}
        {/* The comparison needs only the index, so it never waits for month files. */}
        {(status === 'ready' || loading) && index && <WeatherEffect index={index.days} weather={weather} />}
        {(status === 'ready' || (loading && view)) && <Notes />}
      </div>
    </main>
  );
}
