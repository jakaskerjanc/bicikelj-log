// Past weather beside the usage figures: typical/v1/weather/daily.json, and the dry-day comparison.

import { DataError, getJson } from '../data/api';
import { addDays } from '../trip/time';
import type { AnalyticsDay, IndexDay } from './data';
import { COMPLETE_MINUTES, isComplete, type TrendBar } from './metrics';

/** Daytime (06:00–22:00) rain in mm and mean temperature; null = unknown. */
export interface WeatherDay {
  date: string;
  rain: number | null;
  temp: number | null;
}

export const DRY_MM = 0.2;
export const RAIN_EDGES = [0.2, 2, 10];
export const TEMP_STEP_C = 2;
export const REFERENCE_DAYS = 14;
export const MIN_REFERENCE = 5;
export const MIN_GROUP = 5;
export const FEW_DAYS = 10;

const RAIN_LABELS = ['Dry (under 0.2 mm)', '0.2–2 mm', '2–10 mm', '10 mm or more'];
const TEMP_LABELS = ['2 °C or more colder', 'Within 2 °C', '2 °C or more warmer'];

const isValue = (v: unknown) => v === null || (typeof v === 'number' && Number.isFinite(v));

export function parseWeather(x: unknown): WeatherDay[] {
  const bad = new DataError('weather/daily.json: unexpected shape');
  const days = (x as { days?: unknown } | null)?.days;
  if (!Array.isArray(days)) throw bad;
  return days.map((d): WeatherDay => {
    const { date, rain, temp } = (d ?? {}) as Record<string, unknown>;
    if (typeof date !== 'string' || !isValue(rain) || !isValue(temp)) throw bad;
    return { date, rain: rain as number | null, temp: temp as number | null };
  });
}

export async function fetchWeather(baseUrl: string): Promise<WeatherDay[]> {
  return parseWeather(await getJson(`${baseUrl.replace(/\/?$/, '/')}weather/daily.json`));
}

const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);

/** One entry per trend bar; a week averages the days in `days` that count for that bar. */
export function weatherForBars(
  bars: TrendBar[],
  days: AnalyticsDay[],
  weather: WeatherDay[],
): { rain: number | null; temp: number | null }[] {
  const byDate = new Map(weather.map((w) => [w.date, w]));
  return bars.map((bar) => {
    // A single date shows its own weather, even when its pickups are partial or filtered out.
    const dates =
      bar.from === bar.to
        ? [bar.from]
        : days.filter((d) => d.date >= bar.from && d.date <= bar.to && isComplete(d)).map((d) => d.date);
    const values = (field: 'rain' | 'temp') => dates.flatMap((date) => byDate.get(date)?.[field] ?? []);
    return { rain: mean(values('rain')), temp: mean(values('temp')) };
  });
}

export interface EffectGroup {
  label: string;
  days: number;
  /** Change in daytime pickups against comparable dry days; null with too few days. */
  median: number | null;
  /** 25th and 75th percentile. */
  middle: [number, number] | null;
  fewDays: boolean;
}

/** Linear interpolation between the two nearest values of a sorted list. */
function percentile(sorted: number[], p: number): number {
  const at = (sorted.length - 1) * p;
  const low = Math.floor(at);
  return sorted[low] + (sorted[Math.ceil(at)] - sorted[low]) * (at - low);
}

const median = (values: number[]) => percentile([...values].sort((a, b) => a - b), 0.5);

function toGroup(label: string, changes: number[]): EffectGroup {
  const days = changes.length;
  if (days < MIN_GROUP) return { label, days, median: null, middle: null, fewDays: false };
  const sorted = [...changes].sort((a, b) => a - b);
  return {
    label,
    days,
    median: percentile(sorted, 0.5),
    middle: [percentile(sorted, 0.25), percentile(sorted, 0.75)],
    fewDays: days < FEW_DAYS,
  };
}

/** How daytime pickups on recorded weekdays differed from dry weekdays around them, by rain and temperature. */
export function weatherEffect(index: IndexDay[], weather: WeatherDay[]): { rain: EffectGroup[]; temp: EffectGroup[] } {
  const byDate = new Map(weather.map((w) => [w.date, w]));
  const comparison = index.flatMap((d) => {
    const w = byDate.get(d.date);
    const weekday = d.dayType !== 'sat' && d.dayType !== 'sun' && d.dayType !== 'holiday';
    if (!weekday || d.reduced || d.minutes < COMPLETE_MINUTES || !w || w.rain === null || w.temp === null) return [];
    return [{ date: d.date, pickups: d.daytimePickups, rain: w.rain, temp: w.temp }];
  });
  const dry = comparison.filter((d) => d.rain < DRY_MM);
  const compared = comparison.flatMap((day) => {
    const from = addDays(day.date, -REFERENCE_DAYS);
    const to = addDays(day.date, REFERENCE_DAYS);
    const reference = dry.filter((d) => d !== day && d.date >= from && d.date <= to);
    if (reference.length < MIN_REFERENCE) return [];
    const usual = median(reference.map((d) => d.pickups));
    if (!usual) return [];
    // Rounded so that exactly 2 °C is not lost to binary fractions.
    const warmer = Math.round((day.temp - median(reference.map((d) => d.temp))) * 100) / 100;
    return [{ rain: day.rain, warmer, change: day.pickups / usual - 1 }];
  });
  const changes = (of: typeof compared) => of.map((d) => d.change);
  const rainGroup = (mm: number) => RAIN_EDGES.filter((edge) => mm >= edge).length;
  const tempGroup = (warmer: number) => (warmer <= -TEMP_STEP_C ? 0 : warmer >= TEMP_STEP_C ? 2 : 1);
  return {
    rain: RAIN_LABELS.map((label, i) => toGroup(label, changes(compared.filter((d) => rainGroup(d.rain) === i)))),
    temp: TEMP_LABELS.map((label, i) =>
      toGroup(label, changes(compared.filter((d) => d.rain < DRY_MM && tempGroup(d.warmer) === i))),
    ),
  };
}
