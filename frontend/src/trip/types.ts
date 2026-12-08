import type { LineString } from 'geojson';
import type { Station } from '../data/types';

export interface LngLat {
  lon: number;
  lat: number;
}

export interface Place {
  name: string;
  detail: string;
  at: LngLat;
}

export type Risk = 'safe' | 'risky';
export type TimeMode = 'leave' | 'arrive';

/** What the trip card sets; the day and time come from the availability panel's picker. */
export interface TripChoice {
  from: Place | null;
  to: Place | null;
  timeMode: TimeMode;
  risk: Risk;
}

export interface TripInputs extends TripChoice {
  /** YYYY-MM-DD */
  date: string;
  /** HH:MM */
  time: string;
}

export interface Leg {
  mode: 'walk' | 'bike';
  durationS: number;
  distanceM: number;
  geometry: LineString;
}

export interface StationOdds {
  station: Station;
  chance: number | null;
  acceptable: boolean;
  /** The chance is a live-adjusted forecast (see nowcast.ts), not the typical value. */
  liveAdjusted: boolean;
  /** Live-adjusted bikes (pickup) or free docks (dropoff) expected then; null when there is no live forecast. */
  expected: number | null;
  /** Typical range (10th–90th percentile) of bikes or free docks then; null when the profile has none. */
  usual: [number, number] | null;
}

export type TripResult =
  | {
      kind: 'bike';
      depart: Date;
      arrive: Date;
      legs: [Leg, Leg, Leg];
      pickup: StationOdds;
      dropoff: StationOdds;
      /** A profile read for pickup or drop-off has days_used < LIMITED_DATA_DAYS, or either station is low-confidence. */
      limitedData: boolean;
    }
  | { kind: 'walk'; depart: Date; arrive: Date; legs: [Leg] }
  | { kind: 'no-station'; end: 'start' | 'end' };
