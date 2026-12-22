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
export const REFERENCE_DAYS = 14;
export const MIN_REFERENCE = 5;
export const MIN_GROUP = 5;
/** The warmest temperature band joins the trend line only once it holds more than one short spell. */
export const MIN_WARM = 20;

const RAIN_GROUPS = [
  { label: 'Dry', range: 'under 0.2 mm', from: 0 },
  { label: 'Drizzle', range: '0.2–2 mm', from: DRY_MM },
  { label: 'Rain', range: '2–10 mm', from: 2 },
  { label: 'Heavy rain', range: '10 mm or more', from: 10 },
];
/** Lower edges of the temperature bands, in °C. */
const TEMP_BANDS = [-Infinity, 4, 8, 12, 16];
const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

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
  /** The daytime rain the group covers. */
  range: string;
  days: number;
  /** Median change in daytime pickups against comparable dry days; null with too few days. */
  median: number | null;
}

/** `values` must not be empty. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (sorted.length - 1) / 2;
  return (sorted[Math.floor(at)] + sorted[Math.ceil(at)]) / 2;
}

/** Complete ordinary weekdays with known weather: no weekends, holidays, Christmas week or bridge days. */
function ordinaryDays(index: IndexDay[], weather: WeatherDay[]) {
  const byDate = new Map(weather.map((w) => [w.date, w]));
  return index.flatMap((d) => {
    const w = byDate.get(d.date);
    const weekday = d.dayType !== 'sat' && d.dayType !== 'sun' && d.dayType !== 'holiday';
    if (!weekday || d.reduced || d.minutes < COMPLETE_MINUTES || !w || w.rain === null || w.temp === null) return [];
    return [{ date: d.date, pickups: d.daytimePickups, rain: w.rain, temp: w.temp }];
  });
}

export interface ComparedDay {
  date: string;
  rain: number;
  pickups: number;
  /** Pickups of a dry day at that time of year: the middle dry weekday within REFERENCE_DAYS either side. */
  usual: number;
  /** pickups / usual − 1. */
  change: number;
}

/** Ordinary weekdays with enough dry weekdays around them to compare against. */
export function comparedDays(index: IndexDay[], weather: WeatherDay[]): ComparedDay[] {
  const days = ordinaryDays(index, weather);
  const dry = days.filter((d) => d.rain < DRY_MM);
  return days.flatMap((day) => {
    const from = addDays(day.date, -REFERENCE_DAYS);
    const to = addDays(day.date, REFERENCE_DAYS);
    const reference = dry.filter((d) => d !== day && d.date >= from && d.date <= to);
    if (reference.length < MIN_REFERENCE) return [];
    const usual = median(reference.map((d) => d.pickups));
    if (!usual) return [];
    return [{ date: day.date, rain: day.rain, pickups: day.pickups, usual, change: day.pickups / usual - 1 }];
  });
}

/** How daytime pickups on recorded weekdays differed from dry weekdays around them, by rain. */
export function weatherEffect(index: IndexDay[], weather: WeatherDay[]): EffectGroup[] {
  const compared = comparedDays(index, weather);
  return RAIN_GROUPS.map(({ label, range, from }, i) => {
    const to = RAIN_GROUPS[i + 1]?.from ?? Infinity;
    const changes = compared.filter((d) => d.rain >= from && d.rain < to).map((d) => d.change);
    return { label, range, days: changes.length, median: changes.length < MIN_GROUP ? null : median(changes) };
  });
}

export interface TemperatureTrend {
  /** Dry weekdays, coldest first. */
  days: { date: string; temp: number; pickups: number }[];
  /** The middle day of each temperature band with enough days, coldest first. */
  line: { temp: number; pickups: number }[];
  /** Why the line stops short of the warmest days. */
  warmNote: string | null;
}

export function temperatureTrend(index: IndexDay[], weather: WeatherDay[]): TemperatureTrend {
  const days = ordinaryDays(index, weather)
    .filter((d) => d.rain < DRY_MM)
    .map(({ date, temp, pickups }) => ({ date, temp, pickups }))
    .sort((a, b) => a.temp - b.temp);
  const bands = TEMP_BANDS.map((from, i) => days.filter((d) => d.temp >= from && d.temp < (TEMP_BANDS[i + 1] ?? Infinity)));
  const warm = bands[bands.length - 1];
  const joined = (band: typeof days) => band.length >= (band === warm ? MIN_WARM : MIN_GROUP);
  const line = bands.filter(joined).map((band) => ({
    temp: median(band.map((d) => d.temp)),
    pickups: median(band.map((d) => d.pickups)),
  }));
  let warmNote: string | null = null;
  if (warm.length && !joined(warm)) {
    const counts = new Map<number, number>();
    for (const d of warm) {
      const month = Number(d.date.slice(5, 7)) - 1;
      counts.set(month, (counts.get(month) ?? 0) + 1);
    }
    const [month, n] = [...counts].sort((a, b) => b[1] - a[1])[0];
    warmNote =
      n * 2 > warm.length
        ? `Warmer days so far are mostly from ${MONTH_NAMES[month]}.`
        : 'There are too few warmer days yet to draw the line further.';
  }
  return { days, line, warmNote };
}
