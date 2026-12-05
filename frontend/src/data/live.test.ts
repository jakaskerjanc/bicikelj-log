import { describe, expect, it } from 'vitest';
import { DataError } from './api';
import { LIVE_STALE_MS, isStale, liveCount, liveP, parseLiveStatus } from './live';
import { stationFeatureStates } from './stations';
import { META, makeProfile } from '../test/fixtures';

const feed = (stations: unknown[], last_updated: unknown = '2026-12-05T22:30:55.668Z') => ({
  last_updated,
  ttl: 5,
  version: '3.0',
  data: { stations },
});

describe('parseLiveStatus', () => {
  it('reads v3 counts, flags and the update time', () => {
    const live = parseLiveStatus(
      feed([
        { station_id: '1', num_vehicles_available: 18, num_docks_available: 2, is_installed: true, is_renting: true, is_returning: true },
        { station_id: '2', num_vehicles_available: 0, num_docks_available: 20, is_renting: false },
      ]),
    );
    expect(live.updatedAt?.toISOString()).toBe('2026-12-05T22:30:55.668Z');
    expect(live.stations['1']).toEqual({ bikes: 18, docks: 2, renting: true, returning: true });
    expect(live.stations['2']).toEqual({ bikes: 0, docks: 20, renting: false, returning: true });
  });

  it('accepts v2 names and POSIX seconds', () => {
    const live = parseLiveStatus(feed([{ station_id: 7, num_bikes_available: 3, num_docks_available: 4 }], 1_700_000_000));
    expect(live.updatedAt?.getTime()).toBe(1_700_000_000_000);
    expect(live.stations['7']).toEqual({ bikes: 3, docks: 4, renting: true, returning: true });
  });

  it('an uninstalled station neither rents nor returns', () => {
    const live = parseLiveStatus(feed([{ station_id: '1', num_vehicles_available: 5, num_docks_available: 5, is_installed: false }]));
    expect(live.stations['1']).toMatchObject({ renting: false, returning: false });
  });

  it('skips stations without usable counts and tolerates a missing timestamp', () => {
    const live = parseLiveStatus(
      feed(
        [
          { station_id: '1', num_docks_available: 5 },
          { station_id: '2', num_vehicles_available: -1, num_docks_available: 1 },
          null,
          { station_id: '3', num_vehicles_available: 2, num_docks_available: 8 },
        ],
        null,
      ),
    );
    expect(live).toEqual({ updatedAt: null, stations: { '3': { bikes: 2, docks: 8, renting: true, returning: true } } });
  });

  it('rejects a feed with no usable station, rather than greying out the whole map', () => {
    expect(() => parseLiveStatus(feed([]))).toThrow(DataError);
    expect(() => parseLiveStatus(feed([{ station_id: '1', num_docks_available: 5 }]))).toThrow(DataError);
  });

  it('rejects a document without data.stations', () => {
    expect(() => parseLiveStatus({ data: {} })).toThrow(DataError);
    expect(() => parseLiveStatus(null)).toThrow(DataError);
  });
});

describe('isStale', () => {
  const now = new Date('2026-12-05T12:00:00Z');
  it('is true only past LIVE_STALE_MS, and never without a time', () => {
    expect(isStale(new Date(now.getTime() - LIVE_STALE_MS), now)).toBe(false);
    expect(isStale(new Date(now.getTime() - LIVE_STALE_MS - 1), now)).toBe(true);
    expect(isStale(null, now)).toBe(false);
  });
});

describe('live colours', () => {
  const station = { bikes: 3, docks: 0, renting: true, returning: true };

  it('counts zero while the station is not renting or returning', () => {
    expect(liveCount(station, 'bikes')).toBe(3);
    expect(liveCount({ ...station, renting: false }, 'bikes')).toBe(0);
    expect(liveCount({ ...station, docks: 6, returning: false }, 'docks')).toBe(0);
  });

  it('buckets counts onto the typical scale: none red, 1–2 orange, 3–4 yellow, 5+ green', () => {
    const p = (bikes: number) => liveP({ ...station, bikes }, 'bikes');
    expect([0, 1, 2, 3, 4, 5, 20].map(p)).toEqual([1, 0.45, 0.45, 0.2, 0.2, 0, 0]);
    expect(liveP(station, 'docks')).toBe(1);
    expect(liveP(undefined, 'bikes')).toBeNull();
  });

  it('stationFeatureStates uses live counts when given, grey for stations missing from the feed', () => {
    const live = { updatedAt: null, stations: { '1': { ...station, bikes: 0 } } };
    expect(stationFeatureStates(META, makeProfile('mon'), 36, 'bikes', live)).toEqual([
      { id: '1', p: 1 },
      { id: '2', p: null },
    ]);
    expect(stationFeatureStates(META, makeProfile('mon'), 36, 'bikes')).toEqual([
      { id: '1', p: 0.05 },
      { id: '2', p: 0.05 },
    ]);
  });
});
