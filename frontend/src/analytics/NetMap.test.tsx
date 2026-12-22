import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { META } from '../test/fixtures';
import { netColor, NetMap } from './NetMap';

const maps: { options: Record<string, unknown>; removed: boolean }[] = [];
const setData = vi.fn();
const fitBounds = vi.fn();
let handlers: Record<string, (e: unknown) => void> = {};
let broken = false;

vi.mock('mapbox-gl', () => {
  class Map {
    private sources = new Set<string>();
    private record = { options: {} as Record<string, unknown>, removed: false };
    fitBounds = fitBounds;
    constructor(options: Record<string, unknown>) {
      if (broken) throw new Error('no WebGL');
      this.record.options = options;
      maps.push(this.record);
    }
    on(event: string, layerOrHandler: unknown, handler?: (e: unknown) => void) {
      handlers[event] = (handler ?? layerOrHandler) as (e: unknown) => void;
    }
    addSource(id: string) {
      this.sources.add(id);
    }
    getSource(id: string) {
      return this.sources.has(id) ? { setData } : undefined;
    }
    addLayer() {}
    addControl() {}
    getCanvas() {
      return { style: {} };
    }
    resize() {}
    remove() {
      this.record.removed = true;
    }
  }
  class Popup {
    setLngLat() {
      return this;
    }
    setText() {
      return this;
    }
    addTo() {
      return this;
    }
    remove() {}
  }
  class NavigationControl {}
  return { default: { Map, Popup, NavigationControl, accessToken: '' } };
});

const items = [
  { station: META.stations[0], net: 3 },
  { station: META.stations[1], net: -2 },
];
const load = () => act(() => handlers.load(undefined));

beforeEach(() => {
  maps.length = 0;
  handlers = {};
  broken = false;
  setData.mockClear();
  fitBounds.mockClear();
});

describe('netColor', () => {
  it('has a neutral band under half a bike a day', () => {
    expect([netColor(0.5), netColor(-0.5), netColor(0.49), netColor(-0.49)]).toEqual(['#2563a8', '#b4540a', '#7b8a8f', '#7b8a8f']);
  });
});

describe('NetMap', () => {
  it('makes one map and only updates its data', () => {
    const { rerender, unmount } = render(<NetMap token="pk.test" items={items} />);
    load();
    expect(maps).toHaveLength(1);
    expect(maps[0].options.cooperativeGestures).toBe(true);
    expect(fitBounds).toHaveBeenCalledTimes(1);

    rerender(<NetMap token="pk.test" items={[{ station: META.stations[1], net: 1 }, { station: META.stations[0], net: -4 }]} />);
    expect(maps).toHaveLength(1);
    expect(fitBounds).toHaveBeenCalledTimes(1);
    const features = setData.mock.lastCall![0].features;
    // the larger circle first, so the smaller is drawn on top of it
    expect(features.map((f: { properties: { id: string } }) => f.properties.id)).toEqual(['1', '2']);
    const [big, small] = features.map((f: { properties: { radius: number } }) => f.properties.radius);
    expect((big / small) ** 2).toBeCloseTo(4);

    unmount();
    expect(maps[0].removed).toBe(true);
  });

  it('says so when the map cannot be made', () => {
    broken = true;
    render(<NetMap token="pk.test" items={items} />);
    expect(screen.getByText("Couldn't load the map.")).toBeInTheDocument();
  });

  it('says so when the token is rejected', () => {
    render(<NetMap token="pk.test" items={items} />);
    act(() => handlers.error({ error: { status: 401 } }));
    expect(screen.getByText("Couldn't load the map.")).toBeInTheDocument();
  });
});
