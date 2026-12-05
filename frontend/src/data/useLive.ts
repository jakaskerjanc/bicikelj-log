import { useCallback, useEffect, useState } from 'react';
import { fetchLiveStatus, type LiveStatus } from './live';
import type { LoadStatus } from './useTypical';

/** How often the live feed is re-read while live mode is on and the tab is visible. */
export const LIVE_REFRESH_MS = 30_000;
/** A request still unanswered after this long is given up on and counts as a failure. */
export const LIVE_TIMEOUT_MS = 10_000;

export interface LiveData {
  /**
   * The latest answer, kept while a refresh is in flight or after one fails. Its `updatedAt` is never null:
   * a feed that doesn't say when it was updated gets the time it was fetched.
   */
  live: LiveStatus | null;
  status: LoadStatus;
  retry: () => void;
}

/**
 * Polls the live station_status feed while `enabled`; nothing is fetched while it is off. One request at a
 * time, each given up on after LIVE_TIMEOUT_MS, so a hanging server can't stack requests or have a slow old
 * answer overwrite a newer one.
 */
export function useLive(url: string, enabled: boolean): LiveData {
  const [live, setLive] = useState<LiveStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let current = true;
    let inFlight: AbortController | null = null;
    const load = () => {
      if (inFlight) return;
      const controller = new AbortController();
      inFlight = controller;
      const timeout = setTimeout(() => controller.abort(), LIVE_TIMEOUT_MS);
      fetchLiveStatus(url, controller.signal)
        .then(
          (status) => {
            if (!current) return;
            setLive({ ...status, updatedAt: status.updatedAt ?? new Date() });
            setFailed(false);
          },
          () => {
            if (current) setFailed(true);
          },
        )
        .finally(() => {
          clearTimeout(timeout);
          if (inFlight === controller) inFlight = null;
        });
    };
    const visible = () => document.visibilityState === 'visible';
    const onVisibility = () => {
      if (visible()) load();
    };
    load();
    const timer = setInterval(() => {
      if (visible()) load();
    }, LIVE_REFRESH_MS);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      current = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      inFlight?.abort();
    };
  }, [url, enabled, attempt]);

  const retry = useCallback(() => setAttempt((a) => a + 1), []);
  const status: LoadStatus = failed ? 'error' : live ? 'ready' : 'loading';
  return { live, status, retry };
}
