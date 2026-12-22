import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { analyticsRoutes, makeDays } from './analytics/testData';
import type { StationMapProps } from './map/StationMap';
import { Root } from './Root';
import { allRoutes, BASE_URL, mockFetch, requestedFiles, type Routes } from './test/fixtures';
import { setViewport } from './test/viewport';

const mounts = vi.fn();
vi.mock('./map/StationMap', () => ({
  StationMap: ({ meta, selectedId, onSelect }: StationMapProps) => {
    useEffect(() => void mounts(), []);
    return (
      <div data-testid="map">
        <span data-testid="selected">{selectedId ?? 'none'}</span>
        {meta?.stations.map((s) => (
          <button key={s.id} type="button" onClick={() => onSelect(s.id)}>
            {`select station ${s.id}`}
          </button>
        ))}
      </div>
    );
  },
}));
vi.mock('./analytics/NetMap', () => ({ NetMap: () => null }));

const NOW = new Date('2026-11-02T10:00:00Z');
const liveFeed = {
  last_updated: '2026-11-02T09:59:30Z',
  ttl: 5,
  version: '3.0',
  data: { stations: [{ station_id: '1', num_vehicles_available: 3, num_docks_available: 17 }] },
};
const routes = (): Routes => ({
  ...analyticsRoutes(makeDays('2026-10-01', '2026-11-01')),
  ...allRoutes(),
  'station_status.json': liveFeed,
});

function renderRoot() {
  const fetchFn = mockFetch(routes());
  render(<Root baseUrl={BASE_URL} mapboxToken="pk.test" initialDay="mon" initialSlot={36} now={NOW} />);
  return fetchFn;
}

/** jsdom changes the hash on a link click, but reports it in a later task. */
const go = async (name: string) => {
  await userEvent.click(screen.getByRole('link', { name }));
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
};
const analytics = () => screen.queryByRole('main', { name: 'Analytics' });
const mapRoot = () => screen.getByTestId('map').closest('.root-map') as HTMLElement;

beforeEach(() => {
  history.replaceState(null, '', location.pathname);
  document.title = 'BicikeLJ';
  mounts.mockClear();
});

describe('Root', () => {
  it('shows the map without asking for analytics', async () => {
    const fetchFn = renderRoot();
    await screen.findByRole('button', { name: 'select station 1' });
    expect(analytics()).toBeNull();
    expect(requestedFiles(fetchFn)).not.toContain('index.json');
  });

  it('opens analytics from the address without mounting the map', () => {
    history.replaceState(null, '', '#analytics');
    renderRoot();
    expect(analytics()).toBeInTheDocument();
    expect(screen.queryByTestId('map')).toBeNull();
    expect(mounts).not.toHaveBeenCalled();
  });

  it('shows the map for an unknown hash', () => {
    history.replaceState(null, '', '#nothing');
    renderRoot();
    expect(screen.getByTestId('map')).toBeInTheDocument();
    expect(analytics()).toBeNull();
  });

  it('goes there and back, moving focus and the title', async () => {
    renderRoot();
    await go('Analytics');
    expect(screen.getByRole('heading', { level: 1, name: 'Analytics' })).toHaveFocus();
    expect(document.title).toBe('Analytics – BicikeLJ');

    await go('Map');
    expect(analytics()).toBeNull();
    expect(screen.getByRole('link', { name: 'Analytics' })).toHaveFocus();
    expect(document.title).toBe('BicikeLJ');
  });

  it('keeps the map app as it was, out of reach while hidden', async () => {
    renderRoot();
    await userEvent.click(await screen.findByRole('button', { name: 'select station 1' }));
    await go('Analytics');
    expect(mapRoot()).not.toBeVisible();
    expect(mapRoot()).toHaveAttribute('inert');
    await go('Map');
    expect(mapRoot()).toBeVisible();
    expect(mapRoot()).not.toHaveAttribute('inert');
    expect(screen.getByTestId('selected')).toHaveTextContent('1');
    expect(mounts).toHaveBeenCalledTimes(1);
  });

  it('does not read the live feed while analytics shows', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const fetchFn = renderRoot();
      const liveRequests = () => requestedFiles(fetchFn).filter((f) => f === 'station_status.json').length;
      fireEvent.click(await screen.findByRole('button', { name: 'Live' }));
      await waitFor(() => expect(liveRequests()).toBe(1));
      await go('Analytics');
      act(() => {
        vi.advanceTimersByTime(60_000);
      });
      expect(liveRequests()).toBe(1);
      await go('Map');
      await waitFor(() => expect(liveRequests()).toBe(2));
    } finally {
      vi.useRealTimers();
    }
  });

  it('on a phone hides the Analytics link while the trip card is open', async () => {
    setViewport('mobile');
    renderRoot();
    expect(screen.getByRole('link', { name: 'Analytics' })).toHaveAttribute('href', '#analytics');
    await userEvent.click(screen.getByRole('button', { name: 'Where to?' }));
    expect(screen.queryByRole('link', { name: 'Analytics' })).toBeNull();
  });
});
