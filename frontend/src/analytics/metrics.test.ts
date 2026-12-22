import { describe, expect, it } from 'vitest';
import { addDays } from '../trip/time';
import type { AnalyticsDay, StationDay } from './data';
import { hourly, isComplete, netByStation, rankings, summarize, trend } from './metrics';
import { makeDay, stationDay } from './testData';

const covered = (minutes: number) => [...Array(21).fill(60), minutes - 1260, 0, 0];
const at = (hour: number, n: number) => Array.from({ length: 24 }, (_, h) => (h === hour ? n : 0));
const dates = (from: string, n: number) => Array.from({ length: n }, (_, i) => addDays(from, i));
const oneStation = (date: string, station: Partial<StationDay>, id = '1') =>
  makeDay(date, 'mon', { stations: { [id]: stationDay(station) } });

describe('summarize', () => {
  const days = [makeDay('2026-10-05', 'mon'), makeDay('2026-10-06', 'tue')];

  it('averages over complete days', () => {
    expect(summarize(days)).toEqual({
      completeDays: 2,
      partialDays: 0,
      pickupsPerDay: 2,
      busiest: { date: '2026-10-05', pickups: 2 },
      emptyShare: 0.25,
      fullShare: 0,
      addedPerDay: 18,
    });
  });

  it('only counts a partial day as left out', () => {
    const partial = makeDay('2026-10-07', 'wed', { minutes: covered(1295) });
    expect(isComplete(partial)).toBe(false);
    expect(isComplete(makeDay('2026-10-07', 'wed', { minutes: covered(1296) }))).toBe(true);
    expect(summarize([...days, partial])).toEqual({ ...summarize(days), partialDays: 1 });
    expect(summarize([partial])).toBeNull();
    expect(summarize([])).toBeNull();
  });
});

describe('trend', () => {
  it('has one bar per date up to 92 days', () => {
    const range = { from: '2026-09-11', to: '2026-12-11' }; // 92 days
    const days = [makeDay('2026-09-11', 'fri', { minutes: covered(153) }), makeDay('2026-09-13', 'sun')];
    const { unit, bars } = trend(days, range);
    expect([unit, bars.length]).toEqual(['day', 92]);
    expect(bars[0]).toEqual({ from: '2026-09-11', to: '2026-09-11', pickups: 2, partial: true });
    expect(bars[1]).toEqual({ from: '2026-09-12', to: '2026-09-12', pickups: null, partial: false });
    expect(bars[2]).toEqual({ from: '2026-09-13', to: '2026-09-13', pickups: 2, partial: false });
  });

  it('averages the complete days of each week from 93 days', () => {
    const range = { from: '2026-09-11', to: '2026-12-12' }; // 93 days, starting on a Friday
    const busy = makeDay('2026-09-14', 'mon', { stations: { '1': stationDay({ pickups: at(8, 6) }) } });
    const days = [busy, makeDay('2026-09-15', 'tue'), makeDay('2026-09-16', 'wed', { minutes: covered(100) })];
    const { unit, bars } = trend(days, range);
    expect(unit).toBe('week');
    expect(bars[0]).toEqual({ from: '2026-09-11', to: '2026-09-13', pickups: null, partial: false });
    expect(bars[1]).toEqual({ from: '2026-09-14', to: '2026-09-20', pickups: 4, partial: false });
    expect(bars.at(-1)).toMatchObject({ from: '2026-12-07', to: '2026-12-12' });
  });
});

describe('hourly', () => {
  it('keeps weekdays and weekends apart', () => {
    const sat = makeDay('2026-10-10', 'sat', { stations: { '1': stationDay({ pickups: at(8, 10) }) } });
    const { weekday, off } = hourly([makeDay('2026-10-05', 'mon'), sat]);
    expect([weekday?.[8], off?.[8], weekday?.[9]]).toEqual([2, 10, 0]);
    expect(hourly([sat]).weekday).toBeNull();
    expect(hourly([makeDay('2026-10-05', 'mon')]).off).toBeNull();
  });

  it('averages over covered hours, on a partial day too', () => {
    const minutes = (m: number) => Array.from({ length: 24 }, (_, h) => (h === 8 ? m : h === 3 ? 0 : 60));
    const short = (m: number) => makeDay('2026-10-06', 'tue', { minutes: minutes(m), stations: { '1': stationDay({ pickups: at(8, 10) }) } });
    expect(hourly([makeDay('2026-10-05', 'mon'), short(44)]).weekday?.[8]).toBe(2);
    expect(hourly([makeDay('2026-10-05', 'mon'), short(45)]).weekday?.[8]).toBe(6);
    expect(hourly([short(45)]).weekday?.[3]).toBeNull();
  });
});

describe('rankings', () => {
  it('ranks busiest by pickups plus returns per station-day, empty and full by polls', () => {
    const a = makeDay('2026-10-05', 'mon', {
      stations: { '1': stationDay({ pickups: at(8, 2), returns: at(9, 4), polls: 100, empty: 100, full: 1 }) },
    });
    const b = makeDay('2026-10-06', 'tue', {
      stations: { '1': stationDay({ pickups: at(8, 2), polls: 300, empty: 0, full: 0 }) },
    });
    const { busiest, empty, full } = rankings([a, b]);
    expect(busiest).toEqual([{ id: '1', value: 4 }]);
    expect(empty).toEqual([{ id: '1', value: 0.25 }]);
    expect(full).toEqual([{ id: '1', value: 0.0025 }]);
  });

  it('ignores a station-day with too few steps', () => {
    const good = oneStation('2026-10-05', { pickups: at(8, 2) });
    const gappy = (steps: number) => oneStation('2026-10-06', { pickups: at(8, 10), steps });
    expect(rankings([good, gappy(258)]).busiest).toEqual([{ id: '1', value: 2 }]);
    expect(rankings([good, gappy(259)]).busiest).toEqual([{ id: '1', value: 6 }]);
  });

  it('needs complete station-days on at least half of the counted days', () => {
    const counted = (n: number) => dates('2026-10-05', n).map((d, i) => oneStation(d, {}, i < (n === 3 ? 1 : 2) ? '9' : '1'));
    expect(rankings(counted(3)).busiest.map((r) => r.id)).toEqual(['1']);
    expect(rankings(counted(4)).busiest.map((r) => r.id)).toEqual(['1', '9']);
  });

  it('lists at most 8, ties by id', () => {
    const ids = ['10', '9', '2', '1', '3', '4', '5', '6', '7', '8'];
    const day = makeDay('2026-10-05', 'mon', { stations: Object.fromEntries(ids.map((id) => [id, stationDay()])) });
    expect(rankings([day]).busiest.map((r) => r.id)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
  });
});

describe('netByStation', () => {
  const day: AnalyticsDay = makeDay('2026-10-05', 'mon');

  it('is returns minus pickups in the window, most gained first', () => {
    expect(netByStation([day], 'morning')).toEqual([{ id: '2', value: 3 }, { id: '1', value: -2 }]);
    expect(netByStation([day], 'afternoon')).toEqual([{ id: '1', value: 1 }, { id: '2', value: 0 }]);
  });

  it('counts neither window at 10:00', () => {
    const later = oneStation('2026-10-05', { returns: at(10, 5) });
    expect(netByStation([later], 'morning')).toEqual([{ id: '1', value: 0 }]);
    expect(netByStation([later], 'afternoon')).toEqual([{ id: '1', value: 0 }]);
  });

  it('uses the same station-day rules as the rankings', () => {
    const good = oneStation('2026-10-05', { returns: at(8, 2) });
    const gappy = oneStation('2026-10-06', { returns: at(8, 10), steps: 258 });
    expect(netByStation([good, gappy], 'morning')).toEqual([{ id: '1', value: 2 }]);
  });
});
