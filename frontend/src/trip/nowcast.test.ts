import { describe, expect, it } from 'vitest';
import type { LiveStatus } from '../data/live';
import type { Day, NowcastTable, Profile } from '../data/types';
import {
  DECAY_PER_15_MIN,
  NOWCAST_HORIZON_MS,
  nowcastChance,
  nowcastCount,
  tableChance,
  type LiveContext,
} from './nowcast';
import { ljubljanaInstant, type DayCalendar } from './time';

const NO_HOLIDAYS: DayCalendar = new Map();
const MONDAY = '2026-11-02';
const NOW = ljubljanaInstant(MONDAY, '08:00'); // slot 32

/** p_empty table: 0.9 if the station is empty now, 0.1 otherwise, the same in every decile. */
function row(empty: number, other: number) {
  return Array.from({ length: 7 }, (_, count) => Array<number | null>(10).fill(count === 0 ? empty : other));
}
const TABLE: NowcastTable = {
  leadsMin: [15, 30, 60, 120, 240, 480],
  maxCount: 6,
  pEmpty: [row(0.9, 0.1), row(0.8, 0.1), row(0.7, 0.1), row(0.6, 0.1), row(0.5, 0.1), row(0.3, 0.1)],
  pFull: [row(0.2, 0.0), row(0.2, 0.0), row(0.2, 0.0), row(0.2, 0.0), row(0.2, 0.0), row(0.2, 0.0)],
};

/** bikes: 4 at 08:00, 10 from 09:00; p_empty 0.05 everywhere. */
function profiles(): Partial<Record<Day, Profile>> {
  const bikes = Array.from({ length: 96 }, (_, s) => (s >= 36 ? 10 : 4));
  const st = { bikes, docks: bikes.map((b) => 20 - b), p_empty: Array(96).fill(0.05), p_full: Array(96).fill(0.05) };
  return { mon: { profile: 'mon', days_used: 3, stations: { a: st } } };
}

function live(bikes: number, updatedAt = NOW, renting = true): LiveStatus {
  return { updatedAt, stations: { a: { bikes, docks: 20 - bikes, renting, returning: true } } };
}

const ctx = (l: LiveStatus, table: NowcastTable | null = TABLE, now = NOW): LiveContext => ({ live: l, now, table });
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);

describe('tableChance', () => {
  it('reads the cell for the live count bucket and profile decile, interpolating between leads', () => {
    expect(tableChance(TABLE, 'pEmpty', 0, 0.05, 15)).toBeCloseTo(0.9);
    expect(tableChance(TABLE, 'pEmpty', 0, 0.05, 45)).toBeCloseTo(0.75); // halfway 30 -> 60 min
    expect(tableChance(TABLE, 'pEmpty', 0, 0.05, 5)).toBeCloseTo(0.9); // below the first lead
    expect(tableChance(TABLE, 'pEmpty', 12, 0.05, 15)).toBeCloseTo(0.1); // 6+ bucket
  });

  it('is null beyond the last lead', () => {
    expect(tableChance(TABLE, 'pEmpty', 0, 0.05, 481)).toBeNull();
  });

  it('falls back to a nearby decile, and gives up when the row has nothing near', () => {
    const sparse: NowcastTable = { ...TABLE, pEmpty: TABLE.pEmpty.map(() => row(0.9, 0.1).map((r) => r.map((v, d) => (d <= 3 ? v : null)))) };
    expect(tableChance(sparse, 'pEmpty', 0, 0.55, 15)).toBeCloseTo(0.9); // decile 5 empty, decile 3 used
    expect(tableChance(sparse, 'pEmpty', 0, 0.95, 15)).toBeNull(); // deciles 7..9 all empty
  });
});

describe('nowcastCount', () => {
  it('shifts the profile by the live deviation, decaying 0.986 per 15 minutes', () => {
    // live 0 vs profile 4 now: -4 now; at 09:00 profile 10 - 4 * 0.986^4
    const got = nowcastCount(ctx(live(0)), profiles(), NO_HOLIDAYS, 'a', 'bikes', later(60));
    expect(got).toBeCloseTo(10 - 4 * DECAY_PER_15_MIN ** 4, 6);
  });

  it('is the live value right now', () => {
    expect(nowcastCount(ctx(live(7)), profiles(), NO_HOLIDAYS, 'a', 'bikes', NOW)).toBeCloseTo(7);
  });

  it('never goes below zero', () => {
    const bigDrop = profiles();
    expect(nowcastCount(ctx(live(0)), bigDrop, NO_HOLIDAYS, 'a', 'bikes', later(15))).toBeGreaterThanOrEqual(0);
  });

  it('is null (plain profile) when live data is missing, stale, too far ahead or in the past', () => {
    const p = profiles();
    expect(nowcastCount(null, p, NO_HOLIDAYS, 'a', 'bikes', later(60))).toBeNull();
    expect(nowcastCount(ctx({ updatedAt: NOW, stations: {} }), p, NO_HOLIDAYS, 'a', 'bikes', later(60))).toBeNull();
    const old = new Date(NOW.getTime() - 11 * 60_000);
    expect(nowcastCount(ctx(live(0, old)), p, NO_HOLIDAYS, 'a', 'bikes', later(60))).toBeNull();
    expect(nowcastCount(ctx(live(0)), p, NO_HOLIDAYS, 'a', 'bikes', new Date(NOW.getTime() + NOWCAST_HORIZON_MS + 1))).toBeNull();
    expect(nowcastCount(ctx(live(0)), p, NO_HOLIDAYS, 'a', 'bikes', later(-30))).toBeNull();
    expect(nowcastCount(ctx(live(0)), p, NO_HOLIDAYS, 'zzz', 'bikes', later(60))).toBeNull();
  });
});

describe('nowcastChance', () => {
  it('uses the table: an empty station now is likely still empty soon', () => {
    expect(nowcastChance(ctx(live(0)), profiles(), NO_HOLIDAYS, 'a', 'pickup', later(15))).toBeCloseTo(0.1);
    expect(nowcastChance(ctx(live(5)), profiles(), NO_HOLIDAYS, 'a', 'pickup', later(15))).toBeCloseTo(0.9);
  });

  it('reads free docks against p_full for a drop-off', () => {
    expect(nowcastChance(ctx(live(20)), profiles(), NO_HOLIDAYS, 'a', 'dropoff', later(15))).toBeCloseTo(0.8);
  });

  it('counts a station that is not renting as having no bikes', () => {
    expect(nowcastChance(ctx(live(5, NOW, false)), profiles(), NO_HOLIDAYS, 'a', 'pickup', later(15))).toBeCloseTo(0.1);
  });

  it('is null without a table (older meta.json), so the typical chance is used', () => {
    expect(nowcastChance(ctx(live(0), null), profiles(), NO_HOLIDAYS, 'a', 'pickup', later(15))).toBeNull();
  });

  it('is null without fresh live data or beyond the horizon', () => {
    expect(nowcastChance(null, profiles(), NO_HOLIDAYS, 'a', 'pickup', later(15))).toBeNull();
    expect(nowcastChance(ctx(live(0)), profiles(), NO_HOLIDAYS, 'a', 'pickup', later(9 * 60))).toBeNull();
  });
});
