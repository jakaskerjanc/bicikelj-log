import { describe, expect, it } from 'vitest';
import { DataError } from '../data/api';
import { weekdayOf } from '../trip/time';
import type { IndexDay } from './data';
import type { TrendBar } from './metrics';
import { makeDay } from './testData';
import { parseWeather, weatherEffect, weatherForBars, type WeatherDay } from './weather';

const row = (date: string, overrides: Partial<IndexDay> = {}): IndexDay => ({
  date, dayType: weekdayOf(date), reduced: false, minutes: 1440, daytimePickups: 1000, ...overrides,
});
const wx = (date: string, rain: number | null = 0, temp: number | null = 10): WeatherDay => ({ date, rain, temp });
// Ten dry weekdays, 5 to 16 October 2026.
const DRY = ['05', '06', '07', '08', '09', '12', '13', '14', '15', '16'].map((d) => `2026-10-${d}`);
const NEXT = ['2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22', '2026-10-23'];

interface Extra { date: string; rain?: number | null; temp?: number | null; day?: Partial<IndexDay> }
function effect(extra: Extra[], dry = DRY) {
  return weatherEffect(
    [...dry.map((d) => row(d)), ...extra.map((e) => row(e.date, { daytimePickups: 800, ...e.day }))],
    [...dry.map((d) => wx(d)), ...extra.map((e) => wx(e.date, e.rain === undefined ? 5 : e.rain, e.temp === undefined ? 10 : e.temp))],
  );
}
const group = (groups: ReturnType<typeof weatherEffect>['rain'], label: string) => groups.find((g) => g.label === label)!;

describe('weatherEffect rain groups', () => {
  it('gives the median change and the middle half', () => {
    const g = group(effect(NEXT.map((date) => ({ date }))).rain, '2–10 mm');
    expect([g.days, g.fewDays]).toEqual([5, true]);
    expect(g.median).toBeCloseTo(-0.2);
    expect(g.middle![0]).toBeCloseTo(-0.2);
    expect(g.middle![1]).toBeCloseTo(-0.2);
  });

  it('interpolates the percentiles', () => {
    const changes = [500, 600, 700, 800, 900];
    const g = group(effect(NEXT.map((date, i) => ({ date, day: { daytimePickups: changes[i] } }))).rain, '2–10 mm');
    expect(g.median).toBeCloseTo(-0.3);
    expect(g.middle!.map((v) => Math.round(v * 100))).toEqual([-40, -20]);
  });

  it('gives no figure below five days, and drops "few days" from ten', () => {
    const four = group(effect(NEXT.slice(0, 4).map((date) => ({ date }))).rain, '2–10 mm');
    expect(four).toEqual({ label: '2–10 mm', days: 4, median: null, middle: null, fewDays: false });
    const ten = group(effect([...NEXT, ...NEXT.map((_, i) => `2026-10-${26 + i}`)].map((date) => ({ date }))).rain, '2–10 mm');
    // Dry days 15 or more days back are not references, so only the days that still have five count.
    expect(ten.days).toBeLessThan(10);
    const dense = ['2026-09-28', '2026-09-29', '2026-09-30', '2026-10-01', '2026-10-02', ...NEXT].map((date) => ({ date }));
    expect(group(effect(dense).rain, '2–10 mm')).toMatchObject({ days: 10, fewDays: false });
  });

  it('starts each group at its edge', () => {
    const { rain } = effect([0.19, 0.2, 2, 10].map((mm, i) => ({ date: NEXT[i], rain: mm })));
    expect(rain.map((g) => [g.label, g.days])).toEqual([
      ['Dry (under 0.2 mm)', 11], ['0.2–2 mm', 1], ['2–10 mm', 1], ['10 mm or more', 1],
    ]);
  });

  it.each<[string, Extra]>([
    ['a Saturday', { date: '2026-10-17' }],
    ['a holiday', { date: '2026-10-19', day: { dayType: 'holiday' } }],
    ['a reduced day', { date: '2026-10-19', day: { reduced: true } }],
    ['a partial day', { date: '2026-10-19', day: { minutes: 1295 } }],
    ['unknown rain', { date: '2026-10-19', rain: null }],
    ['unknown temperature', { date: '2026-10-19', temp: null }],
  ])('leaves out %s', (_, extra) => {
    expect(effect([extra]).rain.map((g) => g.days)).toEqual([10, 0, 0, 0]);
  });

  it('needs five dry days within 14 days, not counting the day itself', () => {
    const wet = (date: string) => group(effect([{ date }], DRY.slice(0, 5)).rain, '2–10 mm').days; // 5–9 October
    expect(wet('2026-10-19')).toBe(1); // 14 days after the 5th
    expect(wet('2026-10-20')).toBe(0); // the 5th is now 15 days away
    // Five dry days: each has only four others.
    expect(effect([], DRY.slice(0, 5)).rain[0].days).toBe(0);
  });
});

describe('weatherEffect temperature groups', () => {
  it('uses dry days only, and 2 °C counts as colder or warmer', () => {
    const { temp } = effect([
      { date: NEXT[0], rain: 0, temp: 8 },
      { date: NEXT[1], rain: 0, temp: 12 },
      { date: NEXT[2], rain: 5, temp: 2 },
    ]);
    expect(temp.map((g) => [g.label, g.days])).toEqual([
      ['2 °C or more colder', 1], ['Within 2 °C', 10], ['2 °C or more warmer', 1],
    ]);
  });
});

describe('weatherForBars', () => {
  const bar = (from: string, to = from): TrendBar => ({ from, to, pickups: null, partial: false });

  it('gives a day its own weather, or nulls', () => {
    expect(weatherForBars([bar('2026-10-05'), bar('2026-10-06')], [], [wx('2026-10-05', 3.4, 8)])).toEqual([
      { rain: 3.4, temp: 8 },
      { rain: null, temp: null },
    ]);
  });

  it('averages the complete days of a week that have a value', () => {
    const short = Array.from({ length: 24 }, (_, h) => (h < 3 ? 60 : 0));
    const days = [
      makeDay('2026-10-05', 'mon'), makeDay('2026-10-06', 'tue'), makeDay('2026-10-07', 'wed', { minutes: short }),
    ];
    const weather = [wx('2026-10-05', 2, 10), wx('2026-10-06', null, 14), wx('2026-10-07', 50, 30), wx('2026-10-08', 50, 30)];
    expect(weatherForBars([bar('2026-10-05', '2026-10-11')], days, weather)).toEqual([{ rain: 2, temp: 12 }]);
    expect(weatherForBars([bar('2026-10-05', '2026-10-11')], days, [wx('2026-10-05', null, null)])).toEqual([
      { rain: null, temp: null },
    ]);
  });
});

describe('parseWeather', () => {
  it('reads the daily file', () => {
    const days = [wx('2026-10-05', null, 8)];
    expect(parseWeather({ source: 'ARSO', days })).toEqual(days);
  });

  it.each([{}, { days: [{ date: '2026-10-05', rain: '1', temp: 2 }] }, { days: [{ rain: 1, temp: 2 }] }])('rejects %j', (bad) => {
    expect(() => parseWeather(bad)).toThrow(DataError);
  });
});
