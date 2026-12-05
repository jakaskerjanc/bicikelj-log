import { DataError, getJson } from './api';
import type { Mode } from './types';

/** One station's state in the live GBFS station_status feed. */
export interface LiveStation {
  bikes: number;
  docks: number;
  /** False when the station is not installed or not renting bikes out. */
  renting: boolean;
  /** False when the station is not installed or not taking bikes back. */
  returning: boolean;
}

export interface LiveStatus {
  /** When the operator last updated the feed; null if it didn't say. */
  updatedAt: Date | null;
  /** By GBFS station_id, the same ids as meta.json. */
  stations: Record<string, LiveStation>;
}

/** Live mode before the first answer: every station is grey. */
export const NO_LIVE: LiveStatus = { updatedAt: null, stations: {} };

function isObject(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

const count = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : null);

/** GBFS v3 gives an ISO timestamp, v2 POSIX seconds. */
function parseTimestamp(x: unknown): Date | null {
  const t = typeof x === 'string' ? new Date(x) : typeof x === 'number' ? new Date(x * 1000) : null;
  return t && !Number.isNaN(t.getTime()) ? t : null;
}

/**
 * Parses a GBFS station_status document; stations without usable counts are left out (grey on the map).
 * A feed with no usable station at all is an error, not an all-grey map.
 */
export function parseLiveStatus(x: unknown): LiveStatus {
  if (!isObject(x) || !isObject(x.data) || !Array.isArray(x.data.stations)) {
    throw new DataError('station_status.json: unexpected shape');
  }
  const stations: Record<string, LiveStation> = {};
  for (const s of x.data.stations) {
    if (!isObject(s) || (typeof s.station_id !== 'string' && typeof s.station_id !== 'number')) continue;
    const bikes = count(s.num_vehicles_available ?? s.num_bikes_available);
    const docks = count(s.num_docks_available);
    if (bikes === null || docks === null) continue;
    const installed = s.is_installed !== false;
    stations[String(s.station_id)] = {
      bikes,
      docks,
      renting: installed && s.is_renting !== false,
      returning: installed && s.is_returning !== false,
    };
  }
  if (Object.keys(stations).length === 0) throw new DataError('station_status.json: no stations');
  return { updatedAt: parseTimestamp(x.last_updated), stations };
}

export async function fetchLiveStatus(url: string, signal?: AbortSignal): Promise<LiveStatus> {
  return parseLiveStatus(await getJson(url, signal));
}

/** A feed last updated longer ago than this is flagged as possibly stale: the operator's side may be stuck. */
export const LIVE_STALE_MS = 10 * 60_000;

export function isStale(updatedAt: Date | null, now: Date): boolean {
  return updatedAt !== null && now.getTime() - updatedAt.getTime() > LIVE_STALE_MS;
}

/** Bikes (bikes mode) or free docks (docks mode) usable right now: 0 while the station isn't renting / returning. */
export function liveCount(station: LiveStation, mode: Mode): number {
  return mode === 'bikes' ? (station.renting ? station.bikes : 0) : station.returning ? station.docks : 0;
}

/**
 * A live count placed on the typical colour scale (see THRESHOLDS): none is the "empty"/"full" red,
 * 1–2 orange, 3–4 yellow, 5 or more green. Null (grey) when the feed has no such station.
 */
export function liveP(station: LiveStation | undefined, mode: Mode): number | null {
  if (!station) return null;
  const n = liveCount(station, mode);
  return n === 0 ? 1 : n <= 2 ? 0.45 : n <= 4 ? 0.2 : 0;
}
