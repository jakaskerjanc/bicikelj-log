import type { FeatureCollection, Point } from 'geojson';
import { liveP, type LiveStatus } from './live';
import { SLOTS_PER_DAY, type Meta, type Mode, type Profile, type Series } from './types';

const NO_DATA: Series = Array<number | null>(SLOTS_PER_DAY).fill(null);

/** Chance the station is empty (bikes mode) or full (docks mode), per slot. */
export function probabilities(profile: Profile | null, id: string, mode: Mode): Series {
  return profile?.stations[id]?.[mode === 'bikes' ? 'p_empty' : 'p_full'] ?? NO_DATA;
}

/** Typical bikes (bikes mode) or free docks (docks mode), per slot. */
export function counts(profile: Profile | null, id: string, mode: Mode): Series {
  return profile?.stations[id]?.[mode === 'bikes' ? 'bikes' : 'docks'] ?? NO_DATA;
}

/** The usual range (10th–90th percentile) of bikes or free docks at `slot`; null when the profile has none. */
export function usualRange(profile: Profile | null, id: string, mode: Mode, slot: number): [number, number] | null {
  const s = profile?.stations[id];
  const lo = s?.[mode === 'bikes' ? 'bikes_p10' : 'docks_p10']?.[slot];
  const hi = s?.[mode === 'bikes' ? 'bikes_p90' : 'docks_p90']?.[slot];
  return lo === null || lo === undefined || hi === null || hi === undefined ? null : [lo, hi];
}

/** `3–11` or, for a single number, `3`. */
export function formatRange([lo, hi]: [number, number]): string {
  return lo === hi ? `${lo}` : `${lo}–${hi}`;
}

/**
 * Per-station value the map colours by: the typical chance at `slot`, or with `live` set the live count on the
 * same scale. Stations missing from the profile (or the live feed) are null (grey).
 */
export function stationFeatureStates(
  meta: Meta,
  profile: Profile | null,
  slot: number,
  mode: Mode,
  live: LiveStatus | null = null,
): { id: string; p: number | null }[] {
  return meta.stations.map((s) => ({
    id: s.id,
    p: live ? liveP(live.stations[s.id], mode) : probabilities(profile, s.id, mode)[slot],
  }));
}

export function stationsGeoJson(meta: Meta): FeatureCollection<Point, { id: string }> {
  return {
    type: 'FeatureCollection',
    features: meta.stations.map((s) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
      properties: { id: s.id },
    })),
  };
}

/** GBFS names are UPPERCASE: "PREŠERNOV TRG-PETKOVŠKOVO NABREŽJE" → "Prešernov Trg-Petkovškovo Nabrežje". */
export function titleCase(name: string): string {
  return name
    .toLocaleLowerCase('sl')
    .replace(/(^|[\s-])(\p{L})/gu, (_, sep: string, ch: string) => sep + ch.toLocaleUpperCase('sl'));
}

export function formatPercent(p: number | null): string {
  return p === null ? 'no data' : `${Math.round(p * 100)} %`;
}
