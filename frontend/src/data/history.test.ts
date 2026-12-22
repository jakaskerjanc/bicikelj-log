import { describe, expect, it } from 'vitest';
import { parseHistoryDay, parseHistoryIndex, readingAt, snapshotAt, type HistoryDay } from './history';

const at = (iso: string) => new Date(iso);
const t = (iso: string) => at(iso).getTime() / 1000;

const DAY: HistoryDay = {
  date: '2026-11-01',
  ts: [t('2026-11-01T07:00:00Z'), t('2026-11-01T07:05:00Z'), t('2026-11-01T09:00:00Z')],
  stations: {
    '1': { bikes: [3, null, 8], docks: [17, null, 12] },
    '2': { bikes: [null, null, 1], docks: [null, null, 21] },
  },
};

describe('readingAt', () => {
  it('returns the nearest recorded value with its own time', () => {
    expect(readingAt(DAY, '1', at('2026-11-01T07:04:00Z'))).toEqual({
      recordedAt: at('2026-11-01T07:00:00Z'), // 07:05 has nothing for this station
      bikes: 3,
      docks: 17,
    });
  });

  it('gives nothing in a gap, for an unknown station, or when the station was not recorded', () => {
    expect(readingAt(DAY, '1', at('2026-11-01T08:00:00Z'))).toBeNull();
    expect(readingAt(DAY, '9', at('2026-11-01T07:00:00Z'))).toBeNull();
    expect(readingAt(DAY, '2', at('2026-11-01T07:00:00Z'))).toBeNull();
  });

  it('accepts a value exactly 10 minutes away', () => {
    expect(readingAt(DAY, '1', at('2026-11-01T09:10:00Z'))?.bikes).toBe(8);
    expect(readingAt(DAY, '1', at('2026-11-01T09:10:01Z'))).toBeNull();
  });
});

it('snapshotAt holds only the stations with a value at that time', () => {
  expect(snapshotAt(DAY, at('2026-11-01T07:00:00Z')).stations).toEqual({
    '1': { bikes: 3, docks: 17, renting: true, returning: true },
  });
});

describe('parsing', () => {
  it('sorts the index and drops anything that is not a date', () => {
    expect(parseHistoryIndex({ days: ['2026-11-02', 'x', '2026-11-01'] })).toEqual(['2026-11-01', '2026-11-02']);
    expect(() => parseHistoryIndex({})).toThrow();
  });

  it('accepts a well-formed day and rejects mismatched columns or another date', () => {
    expect(parseHistoryDay(DAY, '2026-11-01')).toEqual(DAY);
    expect(() => parseHistoryDay(DAY, '2026-11-02')).toThrow();
    expect(() => parseHistoryDay({ ...DAY, stations: { '1': { bikes: [1], docks: [1] } } }, DAY.date)).toThrow();
  });
});
