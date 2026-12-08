// Station selection for the trip planner: which BicikeLJ station to walk to for a bike and where to
// drop it, judged on typical availability at the moment you actually reach each station. Pure: no network.

import type { Day, Profile, Station } from '../data/types';
import { distanceM } from './geo';
import { nowcastChance, type LiveContext } from './nowcast';
import { profileSlot, type DayCalendar } from './time';
import type { LngLat, Risk, TimeMode } from './types';

/** Stations further than this (straight-line) from the start or end are not considered. */
export const MAX_WALK_M = 1000;
/** Street distance over straight-line distance. */
export const DETOUR = 1.3;
export const WALK_MPS = 4.8 / 3.6;
export const BIKE_MPS = 15 / 3.6;
export const UNLOCK_S = 60;
export const DOCK_S = 60;
/** With no usable station, a trip whose walking estimate is within this is planned on foot instead. */
export const SHORT_WALK_S = 20 * 60;
/** A pickup or drop-off chance at or above this counts as acceptable. */
export const THRESHOLD: Record<Risk, number> = { safe: 0.9, risky: 0.5 };
/**
 * With no acceptable pair, only pairs whose combined chance is at most this far below the likeliest pair's
 * are considered, so walking time never buys a much worse chance.
 */
export const FALLBACK_MARGIN: Record<Risk, number> = { safe: 0.1, risky: 0.2 };
/**
 * Among those, each pair is judged on its estimate plus its chance of failing times this (seconds): what a
 * failed pickup or drop-off is reckoned to cost. A less likely pair must save that much per unit of chance
 * lost, e.g. in Safe 2 minutes for 10 points.
 */
export const FAILURE_COST_S: Record<Risk, number> = { safe: 20 * 60, risky: 10 * 60 };

export type Profiles = Partial<Record<Day, Profile>>;

export interface LegSeconds {
  walk1: number;
  ride: number;
  walk2: number;
}

export interface Timeline {
  depart: Date;
  atPickup: Date;
  atDropoff: Date;
  arrive: Date;
}

export interface SelectQuery {
  from: LngLat;
  to: LngLat;
  time: Date;
  timeMode: TimeMode;
  risk: Risk;
}

export type Selection =
  | { kind: 'bike'; pickup: Station; dropoff: Station; estimate: LegSeconds }
  | { kind: 'walk' }
  | { kind: 'no-station'; end: 'start' | 'end' };

const totalSeconds = ({ walk1, ride, walk2 }: LegSeconds) => walk1 + UNLOCK_S + ride + DOCK_S + walk2;

const walkSeconds = (a: LngLat, b: LngLat) => (distanceM(a, b) * DETOUR) / WALK_MPS;
const rideSeconds = (a: LngLat, b: LngLat) => (distanceM(a, b) * DETOUR) / BIKE_MPS;

/** No usable station at `end`: walk if that is quick enough, otherwise say so. */
const noStation = (q: SelectQuery, end: 'start' | 'end'): Selection =>
  walkSeconds(q.from, q.to) <= SHORT_WALK_S ? { kind: 'walk' } : { kind: 'no-station', end };

/**
 * When you pick the bike up, drop it off, and arrive. `time` is the departure for 'leave' and the arrival
 * for 'arrive'. Each leg is rounded to whole milliseconds first, so an Arrive-by trip lands exactly on `time`.
 */
export function timeline(time: Date, mode: TimeMode, legs: LegSeconds): Timeline {
  const ms = (seconds: number) => Math.round(seconds * 1000);
  const toPickup = ms(legs.walk1);
  const toDropoff = ms(UNLOCK_S) + ms(legs.ride);
  const toArrival = ms(DOCK_S) + ms(legs.walk2);
  const depart = mode === 'leave' ? time.getTime() : time.getTime() - (toPickup + toDropoff + toArrival);
  const atPickup = depart + toPickup;
  const atDropoff = atPickup + toDropoff;
  return {
    depart: new Date(depart),
    atPickup: new Date(atPickup),
    atDropoff: new Date(atDropoff),
    arrive: new Date(atDropoff + toArrival),
  };
}

/**
 * Chance of finding a bike (pickup, 1 − p_empty) or a free dock (dropoff, 1 − p_full) at station `id` at
 * the moment `at`: live-adjusted (see nowcast.ts) when `live` allows it, otherwise from the typical profile
 * of that moment's Ljubljana day. Null when that day's profile, the station or the slot value is missing.
 */
export function stationChance(
  profiles: Profiles,
  calendar: DayCalendar,
  id: string,
  role: 'pickup' | 'dropoff',
  at: Date,
  live: LiveContext | null = null,
): number | null {
  const adjusted = nowcastChance(live, profiles, calendar, id, role, at);
  if (adjusted !== null) return adjusted;
  const { day, slot } = profileSlot(at, calendar);
  const station = profiles[day]?.stations[id];
  if (!station) return null;
  const p = (role === 'pickup' ? station.p_empty : station.p_full)[slot];
  return p === null || p === undefined ? null : 1 - p;
}

interface Candidate {
  pickup: Station;
  dropoff: Station;
  estimate: LegSeconds;
  total: number;
  pickupChance: number;
  dropoffChance: number;
}

const combinedChance = (c: Candidate) => c.pickupChance * c.dropoffChance;

/** Fastest first; equal totals go to the likelier pair. */
const fasterThenLikelier = (a: Candidate, b: Candidate) =>
  a.total - b.total || combinedChance(b) - combinedChance(a);

/** Lowest expected time first, counting a failure as `failureCost` seconds; equal ones go to the likelier pair. */
const lowerExpectedTime = (failureCost: number) => {
  const expected = (c: Candidate) => c.total + (1 - combinedChance(c)) * failureCost;
  return (a: Candidate, b: Candidate) => expected(a) - expected(b) || combinedChance(b) - combinedChance(a);
};

const best = (candidates: Candidate[], compare: (a: Candidate, b: Candidate) => number) =>
  candidates.reduce((winner, c) => (compare(c, winner) < 0 ? c : winner));

/** No pair is acceptable: among pairs nearly as likely as the likeliest, the lowest expected time. */
function fallback(candidates: Candidate[], risk: Risk): Candidate {
  const likeliest = Math.max(...candidates.map(combinedChance));
  // The small epsilon keeps a pair exactly on the margin from dropping out to floating-point rounding.
  const close = candidates.filter((c) => combinedChance(c) >= likeliest - FALLBACK_MARGIN[risk] - 1e-9);
  return best(close, lowerExpectedTime(FAILURE_COST_S[risk]));
}

/**
 * Pick the pickup and drop-off stations for a trip, or decide that walking is faster, or that there is no
 * usable station near the start or the end.
 */
export function selectStations(
  q: SelectQuery,
  stations: Station[],
  profiles: Profiles,
  calendar: DayCalendar,
  live: LiveContext | null = null,
): Selection {
  const pickups = stations.filter((s) => distanceM(q.from, s) <= MAX_WALK_M);
  const dropoffs = stations.filter((s) => distanceM(q.to, s) <= MAX_WALK_M);
  if (pickups.length === 0) return noStation(q, 'start');
  if (dropoffs.length === 0) return noStation(q, 'end');

  const pairs = pickups.flatMap((pickup) =>
    dropoffs.filter((dropoff) => dropoff.id !== pickup.id).map((dropoff) => ({ pickup, dropoff })),
  );
  // The only stations in range are the same ones at both ends, so a bike has nowhere to go.
  if (pairs.length === 0) return { kind: 'walk' };

  let anyPickupData = false;
  const candidates: Candidate[] = [];
  for (const { pickup, dropoff } of pairs) {
    const estimate: LegSeconds = {
      walk1: walkSeconds(q.from, pickup),
      ride: rideSeconds(pickup, dropoff),
      walk2: walkSeconds(dropoff, q.to),
    };
    const { atPickup, atDropoff } = timeline(q.time, q.timeMode, estimate);
    const pickupChance = stationChance(profiles, calendar, pickup.id, 'pickup', atPickup, live);
    const dropoffChance = stationChance(profiles, calendar, dropoff.id, 'dropoff', atDropoff, live);
    if (pickupChance !== null) anyPickupData = true;
    if (pickupChance === null || dropoffChance === null) continue;
    candidates.push({ pickup, dropoff, estimate, total: totalSeconds(estimate), pickupChance, dropoffChance });
  }
  if (candidates.length === 0) return noStation(q, anyPickupData ? 'end' : 'start');

  const minimum = THRESHOLD[q.risk];
  const acceptable = candidates.filter((c) => c.pickupChance >= minimum && c.dropoffChance >= minimum);
  const winner = acceptable.length > 0 ? best(acceptable, fasterThenLikelier) : fallback(candidates, q.risk);

  if (walkSeconds(q.from, q.to) <= winner.total) return { kind: 'walk' };
  return { kind: 'bike', pickup: winner.pickup, dropoff: winner.dropoff, estimate: winner.estimate };
}
