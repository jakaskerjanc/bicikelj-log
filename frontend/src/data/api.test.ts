import { describe, expect, it } from 'vitest';
import { BASE_URL, META, makeProfile, mockFetch, series, stationSeries } from '../test/fixtures';
import type { StationSeries } from './types';
import { DataError, fetchMeta, fetchProfile, parseMeta, parseProfile } from './api';

describe('parseMeta', () => {
  it('accepts a valid document and ignores extra fields', () => {
    expect(parseMeta({ ...META, timezone: 'Europe/Ljubljana', slot_minutes: 15 })).toEqual(META);
  });

  it('rejects a station without coordinates', () => {
    const bad = { ...META, stations: [{ id: '1', name: 'X', capacity: 20 }] };
    expect(() => parseMeta(bad)).toThrow(DataError);
  });

  it('gives an empty holidays list when the field is missing', () => {
    const { holidays: _omitted, ...withoutHolidays } = META;
    expect(parseMeta(withoutHolidays).holidays).toEqual([]);
  });

  it('keeps well-formed holiday dates and drops the rest without failing', () => {
    expect(parseMeta({ ...META, holidays: ['2026-12-25', 7, 'nope'] }).holidays).toEqual(['2026-12-25']);
  });

  it('treats a non-array holidays field as no holidays', () => {
    expect(parseMeta({ ...META, holidays: 'christmas' }).holidays).toEqual([]);
  });
});

describe('parseProfile', () => {
  it('accepts a valid document', () => {
    const doc = makeProfile('mon');
    expect(parseProfile(doc, 'mon')).toEqual(doc);
  });

  it('rejects an array that is not 96 long', () => {
    const doc = makeProfile('mon', { stations: { '1': stationSeries({ bikes: series(5).slice(0, 95) }) } });
    expect(() => parseProfile(doc, 'mon')).toThrow(DataError);
  });

  it('rejects a station missing a field', () => {
    const partial: Partial<StationSeries> = stationSeries();
    delete partial.p_full;
    const doc = { profile: 'mon', days_used: 1, stations: { '1': partial } };
    expect(() => parseProfile(doc, 'mon')).toThrow(DataError);
  });

  it('rejects a document for a different day', () => {
    expect(() => parseProfile(makeProfile('tue'), 'mon')).toThrow(DataError);
  });
});

describe('fetchMeta / fetchProfile', () => {
  it('request <base>meta.json and <base><day>.json', async () => {
    const fetchFn = mockFetch({ 'meta.json': META, 'wed.json': makeProfile('wed') });
    await fetchMeta(BASE_URL);
    await fetchProfile(BASE_URL, 'wed');
    expect(fetchFn.mock.calls.map(([u]) => String(u))).toEqual([`${BASE_URL}meta.json`, `${BASE_URL}wed.json`]);
  });

  it('base URL without trailing slash', async () => {
    const fetchFn = mockFetch({ 'meta.json': META });
    await fetchMeta('https://data.example/typical/v1');
    expect(String(fetchFn.mock.calls[0][0])).toBe('https://data.example/typical/v1/meta.json');
  });

  it('turn HTTP errors into DataError', async () => {
    mockFetch({});
    await expect(fetchMeta(BASE_URL)).rejects.toThrow(DataError);
  });

  it('keep the HTTP status, which a network error has not', async () => {
    const fetchFn = mockFetch({});
    fetchFn.mockResolvedValueOnce(new Response('gone', { status: 404 }));
    await expect(fetchMeta(BASE_URL)).rejects.toMatchObject({ status: 404 });
    fetchFn.mockRejectedValueOnce(new TypeError('offline'));
    await expect(fetchMeta(BASE_URL)).rejects.toMatchObject({ name: 'DataError', status: undefined });
  });

  it('turn non-JSON bodies into DataError', async () => {
    const fetchFn = mockFetch({});
    fetchFn.mockResolvedValueOnce(new Response('<html>', { status: 200 }));
    await expect(fetchMeta(BASE_URL)).rejects.toThrow(DataError);
  });
});

describe('parseMeta nowcast', () => {
  const grid = () => Array.from({ length: 2 }, () => Array.from({ length: 3 }, () => Array<number | null>(10).fill(0.1)));
  const nowcast = { leads_min: [15, 30], max_count: 2, p_empty: grid(), p_full: grid() };

  it('reads the nowcast table', () => {
    expect(parseMeta({ ...META, nowcast }).nowcast).toEqual({
      leadsMin: [15, 30],
      maxCount: 2,
      pEmpty: grid(),
      pFull: grid(),
    });
  });

  it('treats a missing or malformed table as none, without failing the map', () => {
    expect(parseMeta({ ...META, nowcast: undefined }).nowcast).toBeNull();
    expect(parseMeta({ ...META, nowcast: { ...nowcast, leads_min: [30, 15] } }).nowcast).toBeNull();
    expect(parseMeta({ ...META, nowcast: { ...nowcast, p_full: grid().slice(1) } }).nowcast).toBeNull();
    const bad = grid();
    bad[0][0][0] = 2;
    expect(parseMeta({ ...META, nowcast: { ...nowcast, p_empty: bad } }).nowcast).toBeNull();
  });
});

describe('parseMeta special days', () => {
  it('reads special days and drops malformed entries', () => {
    const meta = parseMeta({
      ...META,
      special_days: { '2026-12-24': 'sat', '2026-12-28': 'sat', 'Dec 29': 'sat', '2026-12-30': 'holiday', '2026-12-31': 4 },
    });
    expect(meta.specialDays).toEqual({ '2026-12-24': 'sat', '2026-12-28': 'sat' });
  });

  it('is empty for an older meta.json', () => {
    expect(parseMeta({ ...META, special_days: undefined }).specialDays).toEqual({});
  });
});

describe('2026-12 additive fields', () => {
  it('reads low_confidence on stations', () => {
    const stations = [{ ...META.stations[0], days_used: 1.2, low_confidence: true }, { ...META.stations[1], low_confidence: false }];
    const meta = parseMeta({ ...META, stations });
    expect(meta.stations[0].lowConfidence).toBe(true);
    expect(meta.stations[1].lowConfidence).toBeUndefined();
  });

  it('ignores the per-station K and its weight (backend diagnostics, added 2026-12-09)', () => {
    const stations = [{ ...META.stations[0], k: { weekday: 45.2, weekend: 2 } }, META.stations[1]];
    const meta = parseMeta({ ...META, station_k_weight: 0.5, stations });
    expect(meta.stations[0]).toEqual(parseMeta(META).stations[0]);
  });

  it('keeps valid spread series and drops malformed ones', () => {
    const full = (v: number | null) => Array(96).fill(v);
    const st = { bikes: full(1), docks: full(1), p_empty: full(0), p_full: full(0), bikes_p10: full(0), bikes_p90: full(3), docks_p10: [1, 2] };
    const p = parseProfile({ profile: 'mon', days_used: 2, stations: { '1': st } }, 'mon');
    expect(p.stations['1'].bikes_p90?.[0]).toBe(3);
    expect(p.stations['1'].docks_p10).toBeUndefined();
  });
});
