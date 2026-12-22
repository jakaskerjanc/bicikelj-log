// Every figure on the Analytics page, from the selected days. Definitions: the analytics page spec.

import { addDays, weekdayOf } from '../trip/time';
import type { AnalyticsDay, StationDay } from './data';
import { isOff, type DateRange } from './range';

export const COMPLETE_MINUTES = 1296;
export const COVERED_HOUR_MINUTES = 45;
export const COMPLETE_STATION_SHARE = 0.9;
export const MIN_DAYS_SHARE = 0.5;
export const MAX_DAILY_BARS = 92;
export const RANKED = 8;
/** Local hours, end exclusive. */
export const WINDOWS = { morning: [6, 10], afternoon: [14, 18] } as const;

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const mean = (values: number[]) => sum(values) / values.length;
const dayPickups = (day: AnalyticsDay) => sum(Object.values(day.stations).map((s) => sum(s.pickups)));

export function isComplete(day: AnalyticsDay): boolean {
  return sum(day.minutes) >= COMPLETE_MINUTES;
}

export interface Summary {
  completeDays: number;
  partialDays: number;
  pickupsPerDay: number;
  busiest: { date: string; pickups: number };
  emptyShare: number;
  fullShare: number;
  addedPerDay: number;
}

/** null without a complete day. */
export function summarize(days: AnalyticsDay[]): Summary | null {
  const complete = days.filter(isComplete);
  if (complete.length === 0) return null;
  const totals = complete.map((d) => ({ date: d.date, pickups: dayPickups(d) }));
  const stations = complete.flatMap((d) => Object.values(d.stations));
  const polls = sum(stations.map((s) => s.polls));
  const share = (count: number) => (polls ? count / polls : 0);
  return {
    completeDays: complete.length,
    partialDays: days.length - complete.length,
    pickupsPerDay: mean(totals.map((t) => t.pickups)),
    busiest: totals.reduce((best, t) => (t.pickups > best.pickups ? t : best)),
    emptyShare: share(sum(stations.map((s) => s.empty))),
    fullShare: share(sum(stations.map((s) => s.full))),
    addedPerDay: sum(stations.map((s) => s.added)) / complete.length,
  };
}

export interface TrendBar {
  from: string;
  to: string;
  /** A day's total, or a week's average over its complete days; null = nothing to show. */
  pickups: number | null;
  partial: boolean;
}

export function trend(days: AnalyticsDay[], range: DateRange): { unit: 'day' | 'week'; bars: TrendBar[] } {
  const byDate = new Map(days.map((d) => [d.date, d]));
  const dates: string[] = [];
  for (let date = range.from; date <= range.to; date = addDays(date, 1)) dates.push(date);

  if (dates.length <= MAX_DAILY_BARS) {
    const bars = dates.map((date) => {
      const day = byDate.get(date);
      return { from: date, to: date, pickups: day ? dayPickups(day) : null, partial: !!day && !isComplete(day) };
    });
    return { unit: 'day', bars };
  }

  const weeks: string[][] = [];
  for (const date of dates) {
    if (weeks.length === 0 || weekdayOf(date) === 'mon') weeks.push([]);
    weeks[weeks.length - 1].push(date);
  }
  const bars = weeks.map((week) => {
    const complete = week.flatMap((date) => byDate.get(date) ?? []).filter(isComplete);
    return {
      from: week[0],
      to: week[week.length - 1],
      pickups: complete.length ? mean(complete.map(dayPickups)) : null,
      partial: false,
    };
  });
  return { unit: 'week', bars };
}

/** 24 values: pickups in an average such hour; null = never covered. */
export type Hourly = (number | null)[];

function averageHours(days: AnalyticsDay[]): Hourly | null {
  if (days.length === 0) return null;
  return Array.from({ length: 24 }, (_, hour) => {
    const covered = days.filter((d) => d.minutes[hour] >= COVERED_HOUR_MINUTES);
    if (covered.length === 0) return null;
    return mean(covered.map((d) => sum(Object.values(d.stations).map((s) => s.pickups[hour]))));
  });
}

export function hourly(days: AnalyticsDay[]): { weekday: Hourly | null; off: Hourly | null } {
  return { weekday: averageHours(days.filter((d) => !isOff(d))), off: averageHours(days.filter(isOff)) };
}

export interface Ranked {
  id: string;
  value: number;
}

/** Each station's complete station-days, for stations that have them on enough of the counted days. */
function stationDays(days: AnalyticsDay[]): Map<string, StationDay[]> {
  const complete = days.filter(isComplete);
  const byId = new Map<string, StationDay[]>();
  for (const day of complete) {
    for (const [id, station] of Object.entries(day.stations)) {
      if (station.steps < COMPLETE_STATION_SHARE * day.intervals) continue;
      const list = byId.get(id);
      if (list) list.push(station);
      else byId.set(id, [station]);
    }
  }
  for (const [id, list] of byId) if (list.length < MIN_DAYS_SHARE * complete.length) byId.delete(id);
  return byId;
}

function ranked(byId: Map<string, StationDay[]>, value: (days: StationDay[]) => number | null): Ranked[] {
  return [...byId]
    .flatMap(([id, days]) => {
      const v = value(days);
      return v === null ? [] : [{ id, value: v }];
    })
    .sort((a, b) => b.value - a.value || a.id.localeCompare(b.id, 'en', { numeric: true }));
}

export function rankings(days: AnalyticsDay[]): { busiest: Ranked[]; empty: Ranked[]; full: Ranked[] } {
  const byId = stationDays(days);
  const top = (value: (days: StationDay[]) => number | null) => ranked(byId, value).slice(0, RANKED);
  const share = (field: 'empty' | 'full') => (list: StationDay[]) => {
    const polls = sum(list.map((s) => s.polls));
    return polls ? sum(list.map((s) => s[field])) / polls : null;
  };
  return {
    busiest: top((list) => mean(list.map((s) => sum(s.pickups) + sum(s.returns)))),
    empty: top(share('empty')),
    full: top(share('full')),
  };
}

export type NetWindow = keyof typeof WINDOWS;

/** Returns minus pickups per day in the window, most gained first. */
export function netByStation(days: AnalyticsDay[], window: NetWindow): Ranked[] {
  const [start, end] = WINDOWS[window];
  return ranked(stationDays(days), (list) =>
    mean(list.map((s) => sum(s.returns.slice(start, end)) - sum(s.pickups.slice(start, end)))),
  );
}
