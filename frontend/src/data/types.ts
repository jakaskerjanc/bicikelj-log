// Shapes of the published typical/v1 JSON (backend spec, "Output contract") and UI enums.

export const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type Day = (typeof DAYS)[number];

export type Mode = 'bikes' | 'docks';

export const SLOTS_PER_DAY = 96;

/** One value per 15-minute local slot; null = no data. */
export type Series = (number | null)[];

export interface Station {
  id: string;
  name: string;
  lat: number;
  lon: number;
  capacity: number;
  /** New or long-absent station: little history of its own (meta.json `low_confidence`, added 2026-12). */
  lowConfidence?: boolean;
}

/** One nowcast probability table cell per [lead][live count 0..maxCount][profile decile 0..9]; null = too few observations. */
export type NowcastGrid = (number | null)[][][];

/**
 * meta.json `nowcast`: the observed chance a station is empty (full) at a later time, given its live bikes
 * (free docks) now and its typical chance then, refitted by the nightly job. Absent from older meta.json.
 */
export interface NowcastTable {
  leadsMin: number[];
  maxCount: number;
  pEmpty: NowcastGrid;
  pFull: NowcastGrid;
}

export interface Meta {
  generated_at: string;
  stations: Station[];
  /** Upcoming public holidays as ISO dates (YYYY-MM-DD); empty if the backend doesn't publish any. */
  holidays: string[];
  /**
   * Weekdays read from another day's profile, ISO date → day (e.g. Christmas week → 'sat'); empty when
   * meta.json has none (published before 2026-12).
   */
  specialDays: Record<string, Day>;
  /** Null when meta.json has none (published before 2026-12) or it is malformed. */
  nowcast: NowcastTable | null;
}

export interface StationSeries {
  bikes: Series;
  docks: Series;
  p_empty: Series;
  p_full: Series;
  /** 10th / 90th percentile of the daily values, whole numbers ("usually 3–11 bikes"). Added 2026-12. */
  bikes_p10?: Series;
  bikes_p90?: Series;
  docks_p10?: Series;
  docks_p90?: Series;
}

export interface Profile {
  profile: Day;
  days_used: number;
  stations: Record<string, StationSeries>;
}
