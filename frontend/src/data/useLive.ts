import { useCallback, useEffect, useState } from 'react';
import { fetchLiveStatus, type LiveStatus } from './live';
import type { LoadStatus } from './useTypical';

/** How often the live feed is re-read while live mode is on and the tab is visible. */
export const LIVE_REFRESH_MS = 30_000;

export interface LiveData {
  /** The latest answer, kept while a refresh is in flight or after one fails. */
  live: LiveStatus | null;
  status: LoadStatus;
  retry: () => void;
}

/** Polls the live station_status feed while `enabled`; nothing is fetched while it is off. */
export function useLive(url: string, enabled: boolean): LiveData {
  const [live, setLive] = useState<LiveStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let current = true;
    const load = () =>
      fetchLiveStatus(url).then(
        (status) => {
          if (!current) return;
          setLive(status);
          setFailed(false);
        },
        () => {
          if (current) setFailed(true);
        },
      );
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
    };
  }, [url, enabled, attempt]);

  const retry = useCallback(() => setAttempt((a) => a + 1), []);
  const status: LoadStatus = failed ? 'error' : live ? 'ready' : 'loading';
  return { live, status, retry };
}
