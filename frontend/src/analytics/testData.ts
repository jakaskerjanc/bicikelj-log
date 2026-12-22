import { META } from '../test/fixtures';
import type { Routes } from '../test/fixtures';
import { weekdayOf } from '../trip/time';
import type { AnalyticsDay, DayType, StationDay } from './data';

const hours = (values: Record<number, number> = {}) => Array.from({ length: 24 }, (_, h) => values[h] ?? 0);

export function stationDay(overrides: Partial<StationDay> = {}): StationDay {
  return { pickups: hours(), returns: hours(), added: 9, removed: 0, steps: 287, polls: 192, empty: 48, full: 0, ...overrides };
}

/** A complete day: station 1 has 2 pickups at 8:00 and 1 return at 16:00, station 2 has 3 returns at 8:00. */
export function makeDay(date: string, dayType: DayType, overrides: Partial<AnalyticsDay> = {}): AnalyticsDay {
  return {
    date,
    dayType,
    intervals: 287,
    minutes: Array(24).fill(60),
    stations: {
      '1': stationDay({ pickups: hours({ 8: 2 }), returns: hours({ 16: 1 }) }),
      '2': stationDay({ returns: hours({ 8: 3 }) }),
    },
    ...overrides,
  };
}

const COLUMNS = ['pickups', 'returns', 'added', 'removed', 'steps', 'polls', 'empty', 'full'] as const;

/** The wire format of analytics/YYYY-MM.json. */
export function makeMonthDoc(month: string, days: AnalyticsDay[]) {
  const stations = [...new Set(days.flatMap((d) => Object.keys(d.stations)))].sort();
  return {
    month,
    stations,
    days: days.map(({ date, dayType, intervals, minutes, stations: byId }) => ({
      date,
      day_type: dayType,
      reduced: false,
      intervals,
      minutes,
      ...Object.fromEntries(COLUMNS.map((c) => [c, stations.map((id) => byId[id]?.[c] ?? null)])),
    })),
  };
}

/** meta.json, the index and the month files for these days. */
export function analyticsRoutes(days: AnalyticsDay[]): Routes {
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
  const months = [...new Set(sorted.map((d) => d.date.slice(0, 7)))];
  return {
    'meta.json': META,
    'index.json': {
      first: sorted[0].date,
      last: sorted[sorted.length - 1].date,
      months,
      days: sorted.map((d) => ({
        date: d.date,
        day_type: d.dayType,
        reduced: false,
        minutes: d.minutes.reduce((a, b) => a + b, 0),
        daytime_pickups: Object.values(d.stations).reduce((a, s) => a + s.pickups.slice(6, 22).reduce((x, y) => x + y, 0), 0),
      })),
    },
    ...Object.fromEntries(months.map((m) => [`${m}.json`, makeMonthDoc(m, sorted.filter((d) => d.date.startsWith(m)))])),
  };
}

/** A complete day for every date in from..to, typed by its weekday. */
export function makeDays(from: string, to: string): AnalyticsDay[] {
  const days: AnalyticsDay[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) {
    const date = new Date(t).toISOString().slice(0, 10);
    days.push(makeDay(date, weekdayOf(date)));
  }
  return days;
}
