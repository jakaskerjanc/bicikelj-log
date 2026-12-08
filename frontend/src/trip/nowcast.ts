// Live nowcast for the trip planner (review §4.6): for a time within a few hours of now, the live
// station_status says much more than the typical profile. Pure: no network.
//
// Counts: forecast(t) = profile(t) + (live now − profile(now)) · 0.986^(minutes ahead / 15), so the live
// deviation fades with a ~12 h half-life and the forecast is the live value right now.
// Chances: the nightly job publishes, in meta.json, the observed chance a station was empty (full) at a
// later time given its live bikes (free docks) and its typical chance then (NowcastTable). Without that
// table (an older meta.json) the typical chance is used unchanged.

import { isStale, liveCount, type LiveStatus } from '../data/live';
import type { Day, Mode, NowcastTable, Profile } from '../data/types';
import { profileSlot } from './time';

/** Live data is used for times up to this far ahead. */
export const NOWCAST_HORIZON_MS = 8 * 60 * 60 * 1000;
/** A time this far in the past still counts as now (the planner rounds to the minute). */
const PAST_TOLERANCE_MS = 5 * 60 * 1000;
/** Share of the live deviation from the profile still there 15 minutes later (review §4.6). */
export const DECAY_PER_15_MIN = 0.986;
/** How many profile deciles either side a missing table cell may borrow from. */
const DECILE_REACH = 2;

export interface LiveContext {
  live: LiveStatus;
  /** When the plan is made: leads are counted from here. */
  now: Date;
  /** Null when meta.json has no nowcast table. */
  table: NowcastTable | null;
}

type Profiles = Partial<Record<Day, Profile>>;

/** Minutes from now to `at`, or null when `at` is too far ahead, in the past or the live data is stale. */
function leadMinutes(ctx: LiveContext, at: Date): number | null {
  const ms = at.getTime() - ctx.now.getTime();
  if (ms > NOWCAST_HORIZON_MS || ms < -PAST_TOLERANCE_MS) return null;
  if (ctx.live.updatedAt === null || isStale(ctx.live.updatedAt, ctx.now)) return null;
  return Math.max(0, ms) / 60_000;
}

function cell(row: (number | null)[], decile: number): number | null {
  for (let step = 0; step <= DECILE_REACH; step++) {
    for (const d of step === 0 ? [decile] : [decile - step, decile + step]) {
      const v = row[d];
      if (v !== undefined && v !== null) return v;
    }
  }
  return null;
}

/**
 * Chance a station is empty ('pEmpty') or full ('pFull') `leadMin` minutes from now, given its live count
 * and its typical chance then. Linear between the table's leads; null beyond the last lead or with no data.
 */
export function tableChance(
  table: NowcastTable,
  field: 'pEmpty' | 'pFull',
  count: number,
  p: number,
  leadMin: number,
): number | null {
  const { leadsMin } = table;
  if (leadMin > leadsMin[leadsMin.length - 1]) return null;
  const bucket = Math.min(table.maxCount, Math.max(0, Math.floor(count)));
  const decile = Math.min(9, Math.max(0, Math.floor(p * 10)));
  const at = (i: number) => cell(table[field][i][bucket], decile);
  const hi = leadsMin.findIndex((m) => m >= leadMin);
  if (hi <= 0) return at(0);
  const a = at(hi - 1);
  const b = at(hi);
  if (a === null || b === null) return a ?? b;
  const f = (leadMin - leadsMin[hi - 1]) / (leadsMin[hi] - leadsMin[hi - 1]);
  return a + (b - a) * f;
}

function typicalAt(profiles: Profiles, holidays: ReadonlySet<string>, id: string, at: Date) {
  const { day, slot } = profileSlot(at, holidays);
  const station = profiles[day]?.stations[id];
  return station ? { station, slot } : null;
}

/** Live-adjusted bikes or free docks at `at`; null when the plain profile has to do. */
export function nowcastCount(
  ctx: LiveContext | null,
  profiles: Profiles,
  holidays: ReadonlySet<string>,
  id: string,
  mode: Mode,
  at: Date,
): number | null {
  if (!ctx) return null;
  const lead = leadMinutes(ctx, at);
  const live = ctx.live.stations[id];
  if (lead === null || !live) return null;
  const then = typicalAt(profiles, holidays, id, at);
  const now = typicalAt(profiles, holidays, id, ctx.now);
  const typicalThen = then?.station[mode][then.slot];
  const typicalNow = now?.station[mode][now.slot];
  if (typicalThen === null || typicalThen === undefined || typicalNow === null || typicalNow === undefined) return null;
  const forecast = typicalThen + (liveCount(live, mode) - typicalNow) * DECAY_PER_15_MIN ** (lead / 15);
  return Math.max(0, forecast);
}

/** Live-adjusted chance of a bike (pickup) or a free dock (dropoff) at `at`; null when the typical chance has to do. */
export function nowcastChance(
  ctx: LiveContext | null,
  profiles: Profiles,
  holidays: ReadonlySet<string>,
  id: string,
  role: 'pickup' | 'dropoff',
  at: Date,
): number | null {
  if (!ctx?.table) return null;
  const lead = leadMinutes(ctx, at);
  const live = ctx.live.stations[id];
  if (lead === null || !live) return null;
  const then = typicalAt(profiles, holidays, id, at);
  const p = then?.station[role === 'pickup' ? 'p_empty' : 'p_full'][then.slot];
  if (p === null || p === undefined) return null;
  const count = liveCount(live, role === 'pickup' ? 'bikes' : 'docks');
  const q = tableChance(ctx.table, role === 'pickup' ? 'pEmpty' : 'pFull', count, p, lead);
  return q === null ? null : 1 - q;
}
