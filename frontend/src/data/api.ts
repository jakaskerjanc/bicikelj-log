import {
  DAYS,
  SLOTS_PER_DAY,
  type Day,
  type Meta,
  type NowcastGrid,
  type NowcastTable,
  type Profile,
  type Series,
  type Station,
  type StationSeries,
} from './types';

/** Any failure to fetch or understand a published document. */
export class DataError extends Error {
  override name = 'DataError';
  /** The HTTP status of a non-OK response. */
  status?: number;
}

const FIELDS = ['bikes', 'docks', 'p_empty', 'p_full'] as const;
const SPREAD_FIELDS = ['bikes_p10', 'bikes_p90', 'docks_p10', 'docks_p90'] as const;

function isObject(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

function isSeries(x: unknown): x is Series {
  return (
    Array.isArray(x) &&
    x.length === SLOTS_PER_DAY &&
    x.every((v) => v === null || (typeof v === 'number' && Number.isFinite(v)))
  );
}

function isStation(x: unknown): x is Station {
  return (
    isObject(x) &&
    typeof x.id === 'string' &&
    typeof x.name === 'string' &&
    typeof x.lat === 'number' &&
    typeof x.lon === 'number' &&
    typeof x.capacity === 'number'
  );
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Planner-only field: tolerate anything wrong with it rather than failing the whole map. */
function parseHolidays(x: unknown): string[] {
  return Array.isArray(x) ? x.filter((d): d is string => typeof d === 'string' && ISO_DATE.test(d)) : [];
}

const isProbability = (v: unknown) => v === null || (typeof v === 'number' && v >= 0 && v <= 1);

function isGrid(x: unknown, leads: number, counts: number): x is NowcastGrid {
  return (
    Array.isArray(x) &&
    x.length === leads &&
    x.every(
      (lead) =>
        Array.isArray(lead) &&
        lead.length === counts &&
        lead.every((row) => Array.isArray(row) && row.length === 10 && row.every(isProbability)),
    )
  );
}

/** Planner-only field, added 2026-12: anything missing or malformed means "no nowcast", never a failed map. */
function parseNowcast(x: unknown): NowcastTable | null {
  if (!isObject(x) || !Array.isArray(x.leads_min) || typeof x.max_count !== 'number') return null;
  const leads = x.leads_min;
  if (leads.length === 0 || !leads.every((m, i) => typeof m === 'number' && m > 0 && (i === 0 || m > leads[i - 1]))) {
    return null;
  }
  const counts = x.max_count + 1;
  if (!Number.isInteger(x.max_count) || x.max_count < 0) return null;
  if (!isGrid(x.p_empty, leads.length, counts) || !isGrid(x.p_full, leads.length, counts)) return null;
  return { leadsMin: leads as number[], maxCount: x.max_count, pEmpty: x.p_empty, pFull: x.p_full };
}

/** Planner-only field, added 2026-12: entries that aren't an ISO date mapped to a day are dropped. */
function parseSpecialDays(x: unknown): Record<string, Day> {
  if (!isObject(x)) return {};
  const days: readonly string[] = DAYS;
  return Object.fromEntries(
    Object.entries(x).filter((e): e is [string, Day] => ISO_DATE.test(e[0]) && typeof e[1] === 'string' && days.includes(e[1])),
  );
}

export function parseMeta(x: unknown): Meta {
  if (!isObject(x) || typeof x.generated_at !== 'string' || !Array.isArray(x.stations) || !x.stations.every(isStation)) {
    throw new DataError('meta.json: unexpected shape');
  }
  return {
    generated_at: x.generated_at,
    stations: x.stations.map((s) => {
      const { id, name, lat, lon, capacity } = s;
      const low = (s as unknown as Record<string, unknown>).low_confidence === true;
      return low ? { id, name, lat, lon, capacity, lowConfidence: true } : { id, name, lat, lon, capacity };
    }),
    holidays: parseHolidays(x.holidays),
    specialDays: parseSpecialDays(x.special_days),
    nowcast: parseNowcast(x.nowcast),
  };
}

export function parseProfile(x: unknown, day: Day): Profile {
  const bad = new DataError(`${day}.json: unexpected shape`);
  if (!isObject(x) || x.profile !== day || typeof x.days_used !== 'number' || !isObject(x.stations)) throw bad;
  const stations: Record<string, StationSeries> = {};
  for (const [id, s] of Object.entries(x.stations)) {
    if (!isObject(s) || !FIELDS.every((f) => isSeries(s[f]))) throw bad;
    const station = s as unknown as StationSeries;
    // Optional spread (added 2026-12): a malformed one is dropped rather than failing the day.
    for (const f of SPREAD_FIELDS) if (f in s && !isSeries(s[f])) delete station[f];
    stations[id] = station;
  }
  return { profile: day, days_used: x.days_used, stations };
}

function fileUrl(baseUrl: string, file: string): string {
  return (baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`) + file;
}

/** `signal` aborts the request (e.g. a timeout); an aborted request fails like a network error. */
export async function getJson(url: string, signal?: AbortSignal): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, signal ? { signal } : undefined);
  } catch (cause) {
    throw new DataError(`${url}: network error`, { cause });
  }
  if (!res.ok) throw Object.assign(new DataError(`${url}: HTTP ${res.status}`), { status: res.status });
  try {
    return await res.json();
  } catch (cause) {
    throw new DataError(`${url}: not JSON`, { cause });
  }
}

export async function fetchMeta(baseUrl: string): Promise<Meta> {
  return parseMeta(await getJson(fileUrl(baseUrl, 'meta.json')));
}

export async function fetchProfile(baseUrl: string, day: Day): Promise<Profile> {
  return parseProfile(await getJson(fileUrl(baseUrl, `${day}.json`)), day);
}
