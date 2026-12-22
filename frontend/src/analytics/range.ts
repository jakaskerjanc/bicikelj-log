// The page's date range and weekday filter. Dates are YYYY-MM-DD strings, so they compare as text.

import { addDays } from '../trip/time';
import type { AnalyticsDay, AnalyticsIndex } from './data';

/** Inclusive at both ends. */
export interface DateRange {
  from: string;
  to: string;
}

export type Preset = '4w' | '3m' | 'all';
export type DayFilter = 'all' | 'weekday' | 'off';

const PRESET_DAYS = { '4w': 28, '3m': 91 };

export function presetRange(preset: Preset, index: AnalyticsIndex): DateRange {
  const { first, last } = index;
  if (preset === 'all') return { from: first, to: last };
  const from = addDays(last, 1 - PRESET_DAYS[preset]);
  return { from: from < first ? first : from, to: last };
}

/** The preset that gives this range; the shortest, when several do. */
export function activePreset(range: DateRange, index: AnalyticsIndex): Preset | null {
  const matches = (p: Preset) => {
    const r = presetRange(p, index);
    return r.from === range.from && r.to === range.to;
  };
  return (['4w', '3m', 'all'] as const).find(matches) ?? null;
}

const clamp = (date: string, { first, last }: AnalyticsIndex) => (date < first ? first : date > last ? last : date);

/** A new start date; a start after the end moves the end along. An empty field changes nothing. */
export function withFrom(range: DateRange, from: string, index: AnalyticsIndex): DateRange {
  if (!from) return range;
  const start = clamp(from, index);
  return { from: start, to: range.to < start ? start : range.to };
}

export function withTo(range: DateRange, to: string, index: AnalyticsIndex): DateRange {
  if (!to) return range;
  const end = clamp(to, index);
  return { from: range.from > end ? end : range.from, to: end };
}

/** The published months that the range touches. */
export function monthsIn(range: DateRange, index: AnalyticsIndex): string[] {
  return index.months.filter((m) => m >= range.from.slice(0, 7) && m <= range.to.slice(0, 7));
}

/** Weekend or public holiday. */
export function isOff(day: AnalyticsDay): boolean {
  return day.dayType === 'sat' || day.dayType === 'sun' || day.dayType === 'holiday';
}

export function selectDays(days: AnalyticsDay[], range: DateRange, filter: DayFilter): AnalyticsDay[] {
  return days.filter(
    (d) => d.date >= range.from && d.date <= range.to && (filter === 'all' || isOff(d) === (filter === 'off')),
  );
}
