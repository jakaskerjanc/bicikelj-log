import { describe, expect, it } from 'vitest';
import { DataError } from '../data/api';
import { BASE_URL, mockFetch } from '../test/fixtures';
import { fetchIndex, fetchMonth, parseIndex, parseMonth } from './data';
import { makeDay, makeMonthDoc, stationDay } from './testData';

const day = makeDay('2026-10-05', 'mon');
const doc = () => structuredClone(makeMonthDoc('2026-10', [day])) as any;
const INDEX_DOC = {
  first: '2026-10-05',
  last: '2026-10-05',
  months: ['2026-10'],
  days: [{ date: '2026-10-05', day_type: 'mon', reduced: false, minutes: 1440, daytime_pickups: 2 }],
};

describe('parseMonth', () => {
  it('reads the columns back into stations', () => {
    expect(parseMonth(doc(), '2026-10')).toEqual([day]);
  });

  it('leaves out a station with a null column entry', () => {
    const other = makeDay('2026-10-06', 'tue', { stations: { '3': stationDay() } });
    const [first, second] = parseMonth(makeMonthDoc('2026-10', [day, other]), '2026-10');
    expect(Object.keys(first.stations)).toEqual(['1', '2']);
    expect(Object.keys(second.stations)).toEqual(['3']);
  });

  it.each([
    ['another month', (d: any) => { d.month = '2026-09'; }],
    ['23 minutes', (d: any) => { d.days[0].minutes = d.days[0].minutes.slice(1); }],
    ['a short column', (d: any) => { d.days[0].empty = [1]; }],
    ['a non-numeric count', (d: any) => { d.days[0].added[0] = '9'; }],
    ['23 hourly pickups', (d: any) => { d.days[0].pickups[0] = d.days[0].pickups[0].slice(1); }],
    ['an unknown day type', (d: any) => { d.days[0].day_type = 'someday'; }],
  ])('rejects %s', (_, spoil) => {
    const bad = doc();
    spoil(bad);
    expect(() => parseMonth(bad, '2026-10')).toThrow(DataError);
  });
});

describe('parseIndex', () => {
  it('reads the day rows', () => {
    expect(parseIndex(INDEX_DOC).days).toEqual([
      { date: '2026-10-05', dayType: 'mon', reduced: false, minutes: 1440, daytimePickups: 2 },
    ]);
  });

  it.each([{}, { ...INDEX_DOC, months: [] }])('rejects %j', (bad) => {
    expect(() => parseIndex(bad)).toThrow(DataError);
  });
});

describe('fetching', () => {
  it('requests the two files under analytics/', async () => {
    const fetchFn = mockFetch({ 'index.json': INDEX_DOC, '2026-10.json': doc() });
    await fetchIndex(BASE_URL);
    await fetchMonth(BASE_URL, '2026-10');
    expect(fetchFn.mock.calls.map(([u]) => String(u))).toEqual([
      `${BASE_URL}analytics/index.json`,
      `${BASE_URL}analytics/2026-10.json`,
    ]);
  });
});
