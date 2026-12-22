// Loads what the Analytics page needs: the index, the station names, and the months of the chosen range.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { DataError, fetchMeta } from '../data/api';
import type { Station } from '../data/types';
import { fetchIndex, fetchMonth, type AnalyticsDay, type AnalyticsIndex } from './data';
import { monthsIn, presetRange, type DateRange } from './range';

export interface AnalyticsData {
  status: 'loading' | 'ready' | 'missing' | 'error';
  index: AnalyticsIndex | null;
  stations: Map<string, Station>; // from meta.json
  /** Every loaded day of the months in range, ascending; empty unless 'ready'. */
  days: AnalyticsDay[];
  retry: () => void;
}

/** One promise per file for as long as the page is open; a failed one is forgotten, so it is asked for again. */
function createLoader(baseUrl: string) {
  const cache = new Map<string, Promise<unknown>>();
  function load<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
    let promise = cache.get(key) as Promise<T> | undefined;
    if (!promise) {
      promise = fetcher();
      cache.set(key, promise);
      promise.catch(() => cache.delete(key));
    }
    return promise;
  }
  return {
    index: () => load('index', () => fetchIndex(baseUrl)),
    meta: () => load('meta', () => fetchMeta(baseUrl)),
    month: (month: string) => load(month, () => fetchMonth(baseUrl, month)),
  };
}

const NO_STATIONS = new Map<string, Station>();
const NO_DAYS: AnalyticsDay[] = [];

/** `range` null = the default, 4 weeks. */
export function useAnalytics(baseUrl: string, range: DateRange | null): AnalyticsData {
  const [loader] = useState(() => createLoader(baseUrl));
  const [index, setIndex] = useState<AnalyticsIndex | null>(null);
  const [stations, setStations] = useState<Map<string, Station> | null>(null);
  const [months, setMonths] = useState<Record<string, AnalyticsDay[]>>({});
  const [failure, setFailure] = useState<'missing' | 'error' | null>(null);
  /** The month list that last failed to load, as a key. */
  const [failedMonths, setFailedMonths] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  const wanted = index ? monthsIn(range ?? presetRange('4w', index), index) : null;
  const wantedKey = wanted?.join(',') ?? null;

  useEffect(() => {
    let current = true;
    setFailure(null);
    Promise.allSettled([loader.index(), loader.meta()]).then(([i, m]) => {
      if (!current) return;
      if (i.status === 'fulfilled') setIndex(i.value);
      if (m.status === 'fulfilled') setStations(new Map(m.value.stations.map((s) => [s.id, s])));
      if (i.status === 'rejected' && i.reason instanceof DataError && i.reason.status === 404) setFailure('missing');
      else if (i.status === 'rejected' || m.status === 'rejected') setFailure('error');
    });
    return () => {
      current = false;
    };
  }, [loader, attempt]);

  // Days are read per month from what has arrived, so a slow request for an older range can't replace a newer one.
  useEffect(() => {
    if (!wantedKey) return;
    let current = true;
    setFailedMonths(null);
    for (const month of wantedKey.split(',')) {
      loader.month(month).then(
        (days) => setMonths((prev) => (prev[month] ? prev : { ...prev, [month]: days })),
        () => current && setFailedMonths(wantedKey),
      );
    }
    return () => {
      current = false;
    };
  }, [loader, wantedKey, attempt]);

  const retry = useCallback(() => setAttempt((a) => a + 1), []);
  const loaded = stations !== null && wanted !== null && wanted.every((m) => months[m]);
  const status = failure ?? (wantedKey !== null && failedMonths === wantedKey ? 'error' : loaded ? 'ready' : 'loading');
  // The same array until the data or the months change, so charts and the map are not redone on every render.
  const days = useMemo(
    () => (status === 'ready' && wantedKey ? wantedKey.split(',').flatMap((m) => months[m]) : NO_DAYS),
    [status, wantedKey, months],
  );
  return {
    status,
    index,
    stations: stations ?? NO_STATIONS,
    days,
    retry,
  };
}
