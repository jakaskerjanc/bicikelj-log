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
