// The analytics files: typical/v1/analytics/index.json and analytics/YYYY-MM.json.

import { DataError, getJson } from '../data/api';
import { DAYS, type Day } from '../data/types';

export type DayType = Day | 'holiday';

export interface StationDay {
  /** 24 values each, per local hour. */
  pickups: number[];
  returns: number[];
  /** Bikes brought and taken by likely restocking. */
  added: number;
  removed: number;
  steps: number;
  /** 06:00–22:00 poll counts. */
  polls: number;
  empty: number;
  full: number;
}

export interface AnalyticsDay {
  date: string;
  dayType: DayType;
  intervals: number;
  /** Covered minutes per local hour. */
  minutes: number[];
  /** Stations absent from that day's history are left out. */
  stations: Record<string, StationDay>;
}

export interface IndexDay {
  date: string;
  dayType: DayType;
  reduced: boolean;
  minutes: number;
  daytimePickups: number;
}

export interface AnalyticsIndex {
  first: string;
  last: string;
  months: string[];
  days: IndexDay[];
}

const COUNTS = ['added', 'removed', 'steps', 'polls', 'empty', 'full'] as const;
const HOURLY = ['pickups', 'returns'] as const;

function isObject(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isHours = (x: unknown): x is number[] => Array.isArray(x) && x.length === 24 && x.every(isCount);
const isDate = (x: unknown): x is string => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x);
const isDayType = (x: unknown): x is DayType => x === 'holiday' || (DAYS as readonly unknown[]).includes(x);

export function parseIndex(x: unknown): AnalyticsIndex {
  const bad = new DataError('analytics/index.json: unexpected shape');
  if (!isObject(x) || !isDate(x.first) || !isDate(x.last) || !Array.isArray(x.days)) throw bad;
  if (!Array.isArray(x.months) || x.months.length === 0 || !x.months.every((m) => typeof m === 'string')) throw bad;
  const days = x.days.map((d): IndexDay => {
    if (!isObject(d) || !isDate(d.date) || !isDayType(d.day_type) || typeof d.reduced !== 'boolean') throw bad;
    if (!isCount(d.minutes) || !isCount(d.daytime_pickups)) throw bad;
    return { date: d.date, dayType: d.day_type, reduced: d.reduced, minutes: d.minutes, daytimePickups: d.daytime_pickups };
  });
  return { first: x.first, last: x.last, months: x.months, days };
}

export function parseMonth(x: unknown, month: string): AnalyticsDay[] {
  const bad = new DataError(`analytics/${month}.json: unexpected shape`);
  if (!isObject(x) || x.month !== month || !Array.isArray(x.stations) || !Array.isArray(x.days)) throw bad;
  const ids = x.stations as unknown[];
  if (!ids.every((id) => typeof id === 'string')) throw bad;

  return x.days.map((d): AnalyticsDay => {
    if (!isObject(d) || !isDate(d.date) || !isDayType(d.day_type) || !isCount(d.intervals) || !isHours(d.minutes)) throw bad;
    const column = (name: string, valid: (v: unknown) => boolean): unknown[] => {
      const values = d[name];
      if (!Array.isArray(values) || values.length !== ids.length || !values.every((v) => v === null || valid(v))) throw bad;
      return values;
    };
    const hourlyColumns = HOURLY.map((name) => [name, column(name, isHours)] as const);
    const countColumns = COUNTS.map((name) => [name, column(name, isCount)] as const);
    const columns = [...hourlyColumns, ...countColumns];
    const stations: Record<string, StationDay> = {};
    (ids as string[]).forEach((id, i) => {
      const present = columns.filter(([, values]) => values[i] !== null).length;
      if (present === 0) return;
      if (present !== columns.length) throw bad;
      stations[id] = Object.fromEntries(columns.map(([name, values]) => [name, values[i]])) as unknown as StationDay;
    });
    return { date: d.date, dayType: d.day_type, intervals: d.intervals, minutes: d.minutes, stations };
  });
}

const fileUrl = (baseUrl: string, file: string) => `${baseUrl.replace(/\/?$/, '/')}analytics/${file}`;

export async function fetchIndex(baseUrl: string): Promise<AnalyticsIndex> {
  return parseIndex(await getJson(fileUrl(baseUrl, 'index.json')));
}

export async function fetchMonth(baseUrl: string, month: string): Promise<AnalyticsDay[]> {
  return parseMonth(await getJson(fileUrl(baseUrl, `${month}.json`)), month);
}
