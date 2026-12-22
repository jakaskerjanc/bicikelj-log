import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { BASE_URL, FAIL, mockFetch, NOT_FOUND, requestedFiles } from '../test/fixtures';
import type { DateRange } from './range';
import { analyticsRoutes, makeDays } from './testData';
import { useAnalytics } from './useAnalytics';

const DAYS = makeDays('2026-09-11', '2026-12-21');
const OCTOBER = { from: '2026-10-01', to: '2026-10-31' };
const DECEMBER = { from: '2026-12-01', to: '2026-12-21' };

const render = (range: DateRange | null = null) =>
  renderHook((r: DateRange | null) => useAnalytics(BASE_URL, r), { initialProps: range });

describe('useAnalytics', () => {
  it('loads the last four weeks by default', async () => {
    const fetchFn = mockFetch(analyticsRoutes(DAYS));
    const { result } = render();
    expect(result.current.status).toBe('loading');
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(requestedFiles(fetchFn).sort()).toEqual(['2026-11.json', '2026-12.json', 'index.json', 'meta.json']);
    expect(result.current.days[0].date).toBe('2026-11-01');
    expect(result.current.days.at(-1)?.date).toBe('2026-12-21');
    expect(result.current.index?.first).toBe('2026-09-11');
    expect(result.current.stations.get('1')?.capacity).toBe(20);
  });

  it('asks only for months it does not have', async () => {
    const fetchFn = mockFetch(analyticsRoutes(DAYS));
    const { result, rerender } = render();
    await waitFor(() => expect(result.current.status).toBe('ready'));
    fetchFn.mockClear();

    rerender({ from: '2026-10-15', to: '2026-12-21' });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(requestedFiles(fetchFn)).toEqual(['2026-10.json']);
    expect(result.current.days[0].date).toBe('2026-10-01');

    rerender(DECEMBER);
    expect(result.current.status).toBe('ready');
    expect(requestedFiles(fetchFn)).toEqual(['2026-10.json']);
  });

  it.each([
    ['an index 404', 'index.json', NOT_FOUND, 'missing'],
    ['an index 500', 'index.json', FAIL, 'error'],
    ['a meta.json failure', 'meta.json', FAIL, 'error'],
  ])('reports %s', async (_, file, answer, status) => {
    mockFetch({ ...analyticsRoutes(DAYS), [file]: answer });
    const { result } = render();
    await waitFor(() => expect(result.current.status).toBe(status));
    expect(result.current.days).toEqual([]);
  });

  it('shows no days when a month fails, and retry asks only for that one', async () => {
    const routes = analyticsRoutes(DAYS);
    const november = routes['2026-11.json'];
    routes['2026-11.json'] = FAIL;
    const fetchFn = mockFetch(routes);
    const { result } = render();
    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.days).toEqual([]);

    routes['2026-11.json'] = november;
    fetchFn.mockClear();
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(requestedFiles(fetchFn)).toEqual(['2026-11.json']);
  });

  it('keeps the newer selection when an older request answers later', async () => {
    const routes = analyticsRoutes(DAYS);
    const waiting = new Map<string, () => void>();
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      const file = String(input).split('/').pop()!;
      const answer = () => new Response(JSON.stringify(routes[file]), { status: 200 });
      if (file !== '2026-10.json' && file !== '2026-12.json') return Promise.resolve(answer());
      return new Promise<Response>((resolve) => waiting.set(file, () => resolve(answer())));
    }));

    const { result, rerender } = render(OCTOBER);
    await waitFor(() => expect(waiting.has('2026-10.json')).toBe(true));
    rerender(DECEMBER);
    await waitFor(() => expect(waiting.has('2026-12.json')).toBe(true));
    await act(async () => waiting.get('2026-12.json')!());
    await act(async () => waiting.get('2026-10.json')!());

    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.days.every((d) => d.date.startsWith('2026-12'))).toBe(true);
    expect(result.current.days).toHaveLength(21);
  });
});
