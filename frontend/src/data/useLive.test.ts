import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LIVE_REFRESH_MS, LIVE_TIMEOUT_MS, useLive } from './useLive';

const URL = 'https://feed.example/station_status.json';

const body = (last_updated?: string) => ({
  ...(last_updated ? { last_updated } : {}),
  data: { stations: [{ station_id: '1', num_vehicles_available: 3, num_docks_available: 17 }] },
});

/** A fetch that never answers on its own; it only fails once its request is aborted. */
function hangingFetch() {
  const fn = vi.fn(
    (_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      }),
  );
  vi.stubGlobal('fetch', fn);
  return fn;
}

afterEach(() => vi.useRealTimers());

describe('useLive', () => {
  it('fetches nothing while disabled', () => {
    const fn = hangingFetch();
    renderHook(() => useLive(URL, false));
    expect(fn).not.toHaveBeenCalled();
  });

  it('gives up on a request that never answers and reports an error', async () => {
    vi.useFakeTimers();
    const fn = hangingFetch();
    const { result } = renderHook(() => useLive(URL, true));
    expect(result.current.status).toBe('loading');
    await act(() => vi.advanceTimersByTimeAsync(LIVE_TIMEOUT_MS));
    expect(fn.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(result.current.status).toBe('error');
  });

  it('never has two requests in flight: refreshes while one hangs are skipped', async () => {
    vi.useFakeTimers();
    const fn = hangingFetch();
    renderHook(() => useLive(URL, true));
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(fn).toHaveBeenCalledTimes(1);
    // The hanging request is given up on at 10 s, so the 30 s refresh may start a new one.
    await act(() => vi.advanceTimersByTimeAsync(LIVE_REFRESH_MS));
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('aborts the request in flight when turned off', () => {
    const fn = hangingFetch();
    const { rerender } = renderHook(({ on }) => useLive(URL, on), { initialProps: { on: true } });
    rerender({ on: false });
    expect(fn.mock.calls[0][1]?.signal?.aborted).toBe(true);
  });

  it("uses the feed's update time, or the fetch time when the feed doesn't give one", async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(body('2026-12-05T21:30:00Z'))));
    const withTime = renderHook(() => useLive(URL, true));
    await waitFor(() => expect(withTime.result.current.status).toBe('ready'));
    expect(withTime.result.current.live?.updatedAt?.toISOString()).toBe('2026-12-05T21:30:00.000Z');

    vi.stubGlobal('fetch', vi.fn(async () => Response.json(body())));
    const before = Date.now();
    const without = renderHook(() => useLive(URL, true));
    await waitFor(() => expect(without.result.current.status).toBe('ready'));
    expect(without.result.current.live?.updatedAt?.getTime()).toBeGreaterThanOrEqual(before);
  });

  it('keeps the last good data after a failed refresh', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fn = vi.fn(async () => Response.json(body('2026-12-05T21:30:00Z')));
    vi.stubGlobal('fetch', fn);
    const { result } = renderHook(() => useLive(URL, true));
    await waitFor(() => expect(result.current.status).toBe('ready'));
    fn.mockImplementation(async () => new Response('down', { status: 503 }));
    await act(() => vi.advanceTimersByTimeAsync(LIVE_REFRESH_MS));
    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.live?.stations['1']).toMatchObject({ bikes: 3 });
  });
});
