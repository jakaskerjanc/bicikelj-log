import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchHistoryDay, fetchHistoryIndex, type HistoryDay } from './history';
import type { LoadStatus } from './useTypical';

export interface HistoryData {
  /** Published days, oldest first; empty until the index has loaded. */
  days: string[];
  /** The asked date, or the latest published one while none has been picked. */
  date: string | null;
  /** Null while loading, after an error, and for a date with no published file. */
  day: HistoryDay | null;
  status: LoadStatus;
  retry: () => void;
}

/** Loads the index, then the selected day. Nothing is fetched until history is first switched on. */
export function useHistory(baseUrl: string, picked: string | null, enabled: boolean): HistoryData {
  const [days, setDays] = useState<string[] | null>(null);
  const [loaded, setLoaded] = useState<HistoryDay | null>(null);
  const [indexFailed, setIndexFailed] = useState(false);
  const [failedDate, setFailedDate] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const cache = useRef(new Map<string, HistoryDay>());

  const date = picked ?? days?.at(-1) ?? null;
  const published = date !== null && days !== null && days.includes(date);

  // The index is re-read each time history is switched on, so a tab left open sees newly published days.
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    setIndexFailed(false);
    fetchHistoryIndex(baseUrl).then(
      (d) => current && setDays(d),
      () => current && setIndexFailed(true),
    );
    return () => {
      current = false;
    };
  }, [baseUrl, enabled, attempt]);

  useEffect(() => {
    if (!enabled || !published || date === null) return;
    const cached = cache.current.get(date);
    if (cached) {
      setLoaded(cached);
      return;
    }
    let current = true;
    setFailedDate(null);
    fetchHistoryDay(baseUrl, date).then(
      (day) => {
        cache.current.set(date, day);
        if (current) setLoaded(day);
      },
      () => current && setFailedDate(date),
    );
    return () => {
      current = false;
    };
  }, [baseUrl, enabled, published, date, attempt]);

  const retry = useCallback(() => setAttempt((a) => a + 1), []);
  const day = loaded && loaded.date === date ? loaded : null;
  const failed = days === null ? indexFailed : date !== null && failedDate === date;
  const status: LoadStatus = day ? 'ready' : failed ? 'error' : days !== null && !published ? 'ready' : 'loading';
  return { days: days ?? [], date, day, status, retry };
}
