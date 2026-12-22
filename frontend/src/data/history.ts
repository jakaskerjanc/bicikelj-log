// Recorded history: typical/v1/history/YYYY-MM-DD.json, one local day with every station's counts at every poll.

import { DataError, getJson } from './api';
import type { LiveStatus } from './live';

/** How far from the asked time a recorded value may be and still be shown (polls are 5 minutes apart). */
export const MAX_GAP_S = 10 * 60;

export interface HistoryDay {
  date: string;
  /** Poll times in epoch seconds, ascending. */
  ts: number[];
  /** Parallel to `ts`; null = nothing usable recorded at that poll. */
  stations: Record<string, { bikes: (number | null)[]; docks: (number | null)[] }>;
}

export interface Reading {
  recordedAt: Date;
  bikes: number;
  docks: number;
}

function isObject(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

export function parseHistoryIndex(x: unknown): string[] {
  if (!isObject(x) || !Array.isArray(x.days)) throw new DataError('history/index.json: unexpected shape');
  return x.days.filter((d): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
}

export function parseHistoryDay(x: unknown, date: string): HistoryDay {
  const bad = new DataError(`history/${date}.json: unexpected shape`);
  if (!isObject(x) || x.date !== date || !Array.isArray(x.ts) || !isObject(x.stations)) throw bad;
  const length = x.ts.length;
  if (!x.ts.every((t) => typeof t === 'number')) throw bad;
  const isColumn = (c: unknown) =>
    Array.isArray(c) && c.length === length && c.every((v) => v === null || typeof v === 'number');
  for (const s of Object.values(x.stations)) {
    if (!isObject(s) || !isColumn(s.bikes) || !isColumn(s.docks)) throw bad;
  }
  return { date, ts: x.ts as number[], stations: x.stations as HistoryDay['stations'] };
}

export async function fetchHistoryIndex(baseUrl: string): Promise<string[]> {
  return parseHistoryIndex(await getJson(`${baseUrl.replace(/\/?$/, '/')}history/index.json`));
}

export async function fetchHistoryDay(baseUrl: string, date: string): Promise<HistoryDay> {
  return parseHistoryDay(await getJson(`${baseUrl.replace(/\/?$/, '/')}history/${date}.json`), date);
}

/** The station's recorded value nearest to `at`, or null if there is none within MAX_GAP_S. */
export function readingAt(day: HistoryDay, stationId: string, at: Date): Reading | null {
  const station = day.stations[stationId];
  if (!station) return null;
  const target = at.getTime() / 1000;
  let best: Reading | null = null;
  let bestGap = MAX_GAP_S;
  day.ts.forEach((t, i) => {
    const gap = Math.abs(t - target);
    const bikes = station.bikes[i];
    const docks = station.docks[i];
    if (gap > bestGap || bikes === null || docks === null) return;
    best = { recordedAt: new Date(t * 1000), bikes, docks };
    bestGap = gap;
  });
  return best;
}

/** Every station at `at`, shaped like the live feed so the map colours it the same way. */
export function snapshotAt(day: HistoryDay, at: Date): LiveStatus {
  const stations: LiveStatus['stations'] = {};
  for (const id of Object.keys(day.stations)) {
    const r = readingAt(day, id, at);
    if (r) stations[id] = { bikes: r.bikes, docks: r.docks, renting: true, returning: true };
  }
  return { updatedAt: null, stations };
}
