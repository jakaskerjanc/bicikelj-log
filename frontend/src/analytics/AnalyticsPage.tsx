// The Analytics page: one scrolling page of figures that follow a shared date and weekday filter.

import { useMemo, useState } from 'react';
import { formatPercent } from '../data/stations';
import type { Station } from '../data/types';
import type { AnalyticsDay } from './data';
import { Filters } from './Filters';
import { formatCount, formatDate, formatDay } from './format';
import { HourChart } from './HourChart';
import { hourly, rankings, summarize, trend, type Summary } from './metrics';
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
      <p className="muted">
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
  if (!summary) {
    return <p className="a-message">No complete days in this selection.</p>;
  }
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
        {unit === 'week' && <p className="muted">Weekly averages of complete days.</p>}
        <TrendChart unit={unit} bars={bars} recorded={recorded} weather={barWeather} />
        {barWeather && (
          <>
            <p className="muted">
              Rain and temperature from 6:00 to 22:00.
              {knownTo && knownTo < range.to && ` Weather is known up to ${formatDate(knownTo)}.`}
            </p>
            <WeatherCredit />
          </>
        )}
        {weather.status === 'unavailable' && <WeatherUnavailable />}
      </Section>
      <Section title="Pickups by hour">
        <p className="muted">Pickups in an average hour.</p>
        <HourChart weekday={hours.weekday} off={hours.off} />
      </Section>
      <Section title="Stations">
        <Rankings rankings={rankings(selected)} stations={stations} />
        <p className="muted">Between 6:00 and 22:00. A closed station or a faulty sensor can also look empty or full.</p>
      </Section>
      <NetFlow token={token} days={selected} stations={stations} />
    </>
  );
}

function Notes() {
  return (
    <Section title="How this is measured">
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

export function AnalyticsPage({ baseUrl, mapboxToken }: { baseUrl: string; mapboxToken: string }) {
  const [picked, setPicked] = useState<DateRange | null>(null);
  const [filter, setFilter] = useState<DayFilter>('all');
  const { status, index, stations, days, retry } = useAnalytics(baseUrl, picked);
  const weather = useWeather(baseUrl);
  const range = picked ?? (index ? presetRange('4w', index) : null);
  return (
    <main className="analytics" aria-label="Analytics">
      <header className="a-head">
        <div className="a-wrap">
          <a href="#">Map</a>
          <h1 tabIndex={-1}>Analytics</h1>
        </div>
      </header>
      {index && range && <Filters index={index} range={range} filter={filter} onRange={setPicked} onFilter={setFilter} />}
      <div className="a-wrap a-body">
        {status === 'missing' && <p className="a-message">Analytics isn&apos;t available yet.</p>}
        {status === 'error' && (
          <div className="a-message error">
            <p>Couldn&apos;t load analytics.</p>
            <button type="button" onClick={retry}>
              Retry
            </button>
          </div>
        )}
        {status === 'loading' && (
          <div role="status" aria-label="Loading analytics">
            <div className="skeleton a-skeleton" />
            <div className="skeleton a-skeleton" />
          </div>
        )}
        {status === 'ready' && range && (
          <Figures days={days} range={range} filter={filter} stations={stations} token={mapboxToken} weather={weather} />
        )}
        {/* The comparison needs only the index, so it never waits for month files. */}
        {(status === 'ready' || status === 'loading') && index && <WeatherEffect index={index.days} weather={weather} />}
        {status === 'ready' && <Notes />}
      </div>
    </main>
  );
}
