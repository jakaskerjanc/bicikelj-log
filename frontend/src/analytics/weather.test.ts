import { describe, expect, it } from 'vitest';
import { DataError } from '../data/api';
import { weekdayOf } from '../trip/time';
import type { IndexDay } from './data';
import type { TrendBar } from './metrics';
import { makeDay } from './testData';
import { comparedDays, parseWeather, temperatureTrend, weatherEffect, weatherForBars, type WeatherDay } from './weather';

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
const group = (groups: ReturnType<typeof weatherEffect>, label: string) => groups.find((g) => g.label === label)!;

describe('weatherEffect', () => {
  it('gives the median change, with the range of rain the group covers', () => {
    const changes = [500, 600, 700, 800, 900];
    const g = group(effect(NEXT.map((date, i) => ({ date, day: { daytimePickups: changes[i] } }))), 'Rain');
    expect([g.range, g.days]).toEqual(['2–10 mm', 5]);
    expect(g.median).toBeCloseTo(-0.3);
  });

  it('gives no figure below five days', () => {
    const four = group(effect(NEXT.slice(0, 4).map((date) => ({ date }))), 'Rain');
    expect(four).toEqual({ label: 'Rain', range: '2–10 mm', days: 4, median: null });
  });

  it('starts each group at its edge', () => {
    const rain = effect([0.19, 0.2, 2, 10].map((mm, i) => ({ date: NEXT[i], rain: mm })));
    expect(rain.map((g) => [g.label, g.days])).toEqual([
      ['Dry', 11], ['Drizzle', 1], ['Rain', 1], ['Heavy rain', 1],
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
    expect(effect([extra]).map((g) => g.days)).toEqual([10, 0, 0, 0]);
  });

  it('needs five dry days within 14 days, not counting the day itself', () => {
    const wet = (date: string) => group(effect([{ date }], DRY.slice(0, 5)), 'Rain').days; // 5–9 October
    expect(wet('2026-10-19')).toBe(1); // 14 days after the 5th
    expect(wet('2026-10-20')).toBe(0); // the 5th is now 15 days away
    // Five dry days: each has only four others.
    expect(effect([], DRY.slice(0, 5))[0].days).toBe(0);
  });
});

describe('comparedDays', () => {
  it('pairs each day with the pickups of a dry day at that time of year', () => {
    const days = comparedDays(
      [...DRY.map((d) => row(d)), row(NEXT[0], { daytimePickups: 800 })],
      [...DRY.map((d) => wx(d)), wx(NEXT[0], 5)],
    );
    expect(days.find((d) => d.date === NEXT[0])).toEqual({
      date: NEXT[0], rain: 5, pickups: 800, usual: 1000, change: expect.closeTo(-0.2),
    });
  });
});

describe('temperatureTrend', () => {
  const dates = (from: string, n: number) =>
    Array.from({ length: n }, (_, i) => new Date(Date.parse(`${from}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10));
  const trend = (groups: { from: string; n: number; temp: number; pickups: number }[]) => {
    const days = groups.flatMap((g) => dates(g.from, g.n).map((date) => ({ ...g, date })));
    return temperatureTrend(
      days.map((d) => row(d.date, { dayType: 'mon', daytimePickups: d.pickups })),
      days.map((d) => wx(d.date, 0, d.temp)),
    );
  };

  it('takes dry, complete, ordinary weekdays only', () => {
    const extra = ['2026-10-24', '2026-10-19', '2026-10-20', '2026-10-21'];
    const result = temperatureTrend(
      [row('2026-10-05'), row(extra[0]), row(extra[1]), row(extra[2], { reduced: true }), row(extra[3], { minutes: 100 })],
      [wx('2026-10-05', 0.1, 12), wx(extra[0]), wx(extra[1], 0.2), wx(extra[2]), wx(extra[3])],
    );
    expect(result.days).toEqual([{ date: '2026-10-05', temp: 12, pickups: 1000 }]);
  });

  it('joins the middle day of each band that has five', () => {
    const { line } = trend([
      { from: '2026-10-01', n: 5, temp: 2, pickups: 2000 },
      { from: '2026-10-10', n: 4, temp: 6, pickups: 2500 },
      { from: '2026-10-20', n: 5, temp: 14, pickups: 3800 },
    ]);
    expect(line).toEqual([{ temp: 2, pickups: 2000 }, { temp: 14, pickups: 3800 }]);
  });

  it('leaves the warmest band off the line while it is thin, and says which month it is from', () => {
    const result = trend([
      { from: '2026-10-20', n: 5, temp: 14, pickups: 3800 },
      { from: '2026-09-14', n: 8, temp: 18, pickups: 3400 },
    ]);
    expect(result.line).toEqual([{ temp: 14, pickups: 3800 }]);
    expect(result.warmNote).toBe('Warmer days so far are mostly from September.');
  });

  it('joins the warmest band once it has twenty days', () => {
    const result = trend([{ from: '2027-06-01', n: 20, temp: 22, pickups: 3000 }]);
    expect(result.line).toEqual([{ temp: 22, pickups: 3000 }]);
    expect(result.warmNote).toBeNull();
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
