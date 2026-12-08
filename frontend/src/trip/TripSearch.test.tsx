import { OUTSIDE_NOTICE } from './boundary';
import { useState } from 'react';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FAIL, META, mockFetch } from '../test/fixtures';
import { clearSearchCache, searchPlaces } from './search';
import { TripSearch, type TripSearchProps } from './TripSearch';
import type { Place, TripChoice } from './types';

// Wraps the real searchPlaces so tests can read the AbortSignal the field passes to it.
vi.mock('./search', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./search')>();
  return { ...actual, searchPlaces: vi.fn(actual.searchPlaces) };
});

/** A fetch that never answers, so a search stays in flight until it is aborted. */
const hangingFetch = () => vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));

/** The AbortSignal of the n-th searchPlaces call. */
const searchSignal = (n: number): AbortSignal => {
  const signal = vi.mocked(searchPlaces).mock.calls[n][3];
  if (!signal) throw new Error('searchPlaces was called without a signal');
  return signal;
};

const place = (name: string, lon = 14.5, lat = 46.05): Place => ({ name, detail: '', at: { lon, lat } });

const EMPTY: TripChoice = {
  from: null,
  to: null,
  timeMode: 'leave',
  risk: 'safe',
};

const FORWARD = {
  features: [
    { properties: { name: 'Ljubljana Castle', place_formatted: 'Ljubljana' }, geometry: { coordinates: [14.5086, 46.0488] } },
  ],
};

function setup(overrides: Partial<TripSearchProps> = {}) {
  const props: TripSearchProps = {
    inputs: EMPTY,
    onInputs: vi.fn(),
    open: true,
    onOpen: vi.fn(),
    onClose: vi.fn(),
    collapsible: false,
    pickTarget: null,
    onPickTarget: vi.fn(),
    stations: META.stations,
    token: 'tok',
    onNotice: vi.fn(),
    ...overrides,
  };
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });
  const { unmount } = render(<TripSearch {...props} />);
  return { props, user, unmount };
}

/** The inputs the n-th onInputs update (the last by default) produces from the props' inputs. */
const applied = (props: TripSearchProps, n = -1): TripChoice => {
  const call = vi.mocked(props.onInputs).mock.calls.at(n);
  if (!call) throw new Error('onInputs was not called');
  return call[0](props.inputs);
};

function stubGeolocation(lon: number, lat: number) {
  const getCurrentPosition = vi.fn((success: PositionCallback) =>
    success({ coords: { longitude: lon, latitude: lat } } as GeolocationPosition),
  );
  vi.stubGlobal('navigator', { geolocation: { getCurrentPosition } });
  return getCurrentPosition;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  // Testing Library only waits fake-timer-aware when it sees a `jest` global.
  vi.stubGlobal('jest', { advanceTimersByTime: vi.advanceTimersByTime.bind(vi) });
  clearSearchCache();
  vi.mocked(searchPlaces).mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('TripSearch', () => {
  it('collapsed shows only the Where to? pill, which opens the card', async () => {
    const { props, user } = setup({ collapsible: true, open: false });
    expect(screen.queryByRole('textbox', { name: 'From' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Where to?' }));
    expect(props.onOpen).toHaveBeenCalledTimes(1);
  });

  it('is always open when not collapsible', () => {
    setup({ collapsible: false, open: false });
    expect(screen.getByRole('textbox', { name: 'From' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Where to?' })).not.toBeInTheDocument();
  });

  it('close button calls onClose', async () => {
    const { props, user } = setup();
    await user.click(screen.getByRole('button', { name: 'Close trip' }));
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('shows the chosen place name', () => {
    setup({ inputs: { ...EMPTY, to: place('Office') } });
    expect(screen.getByRole('textbox', { name: 'To' })).toHaveValue('Office');
  });

  it('typing lists matching stations at once and clicking one sets the destination', async () => {
    const { props, user } = setup();
    await user.type(screen.getByRole('textbox', { name: 'To' }), 'pres');
    const option = screen.getByRole('option', { name: /Prešernov Trg-Petkovškovo Nabrežje/ });
    await user.click(option);
    expect(applied(props)).toEqual(expect.objectContaining({ to: expect.objectContaining({ name: 'Prešernov Trg-Petkovškovo Nabrežje' }) }));
  });

  it('Enter on a focused option chooses it', async () => {
    const { props, user } = setup();
    await user.type(screen.getByRole('textbox', { name: 'To' }), 'kongres');
    await user.keyboard('{ArrowDown}{ArrowDown}'); // past "Choose on map"
    expect(document.activeElement).toHaveAttribute('role', 'option');
    expect(document.activeElement).toHaveTextContent('Kongresni');
    await user.keyboard('{Enter}');
    expect(applied(props)).toEqual(expect.objectContaining({ to: expect.objectContaining({ name: 'Kongresni Trg-Šubičeva Ulica' }) }));
  });

  it('lists My location only for From, then Choose on map', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('textbox', { name: 'From' }));
    expect(within(screen.getByRole('listbox')).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'My location',
      'Choose on map',
    ]);
    await user.click(screen.getByRole('textbox', { name: 'To' }));
    expect(within(screen.getByRole('listbox')).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Choose on map',
    ]);
  });

  it('Choose on map starts picking for that field', async () => {
    const { props, user } = setup();
    await user.click(screen.getByRole('textbox', { name: 'To' }));
    await user.click(screen.getByRole('option', { name: 'Choose on map' }));
    expect(props.onPickTarget).toHaveBeenCalledWith('to');
  });

  it('shows a hint while picking', () => {
    setup({ pickTarget: 'from' });
    expect(screen.getByText('Click the map to set the start')).toBeInTheDocument();
  });

  it('hints at the destination when picking To, and nothing otherwise', () => {
    setup({ pickTarget: 'to' });
    expect(screen.getByText('Click the map to set the destination')).toBeInTheDocument();
  });

  it('shows no hint when not picking', () => {
    setup();
    expect(screen.queryByText(/the map to set/)).not.toBeInTheDocument();
  });

  it('searches once, after a 400 ms pause and from 3 characters', async () => {
    const fetchFn = mockFetch({ 'searchbox/forward': FORWARD });
    const { user } = setup();
    await user.type(screen.getByRole('textbox', { name: 'To' }), 'ko');
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetchFn).not.toHaveBeenCalled();

    await user.type(screen.getByRole('textbox', { name: 'To' }), 'lodvor');
    await vi.advanceTimersByTimeAsync(399);
    expect(fetchFn).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(String(fetchFn.mock.calls[0][0])).toContain('searchbox/v1/forward');
    expect(await screen.findByRole('option', { name: /Ljubljana Castle/ })).toBeInTheDocument();
  });

  it('chooses a search result', async () => {
    mockFetch({ 'searchbox/forward': FORWARD });
    const { props, user } = setup();
    await user.type(screen.getByRole('textbox', { name: 'To' }), 'grad');
    await vi.advanceTimersByTimeAsync(400);
    await user.click(await screen.findByRole('option', { name: /Ljubljana Castle/ }));
    expect(applied(props)).toEqual(expect.objectContaining({ to: { name: 'Ljubljana Castle', detail: 'Ljubljana', at: { lon: 14.5086, lat: 46.0488 } } }));
  });

  it('debounces: a keystroke inside the pause restarts the 400 ms wait', async () => {
    const fetchFn = mockFetch({ 'searchbox/forward': FORWARD });
    const { user } = setup();
    const to = screen.getByRole('textbox', { name: 'To' });
    await user.type(to, 'grad');
    await vi.advanceTimersByTimeAsync(300);
    await user.type(to, 'o');
    await vi.advanceTimersByTimeAsync(399);
    expect(fetchFn).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(String(fetchFn.mock.calls[0][0])).toContain('q=grado');
  });

  it('aborts the in-flight search when the query changes', async () => {
    hangingFetch();
    const { user } = setup();
    const to = screen.getByRole('textbox', { name: 'To' });
    await user.type(to, 'grad');
    await vi.advanceTimersByTimeAsync(400);
    expect(searchSignal(0).aborted).toBe(false);
    await user.type(to, 'x');
    expect(searchSignal(0).aborted).toBe(true);
  });

  it('aborts the in-flight search when the field unmounts', async () => {
    hangingFetch();
    const { user, unmount } = setup();
    await user.type(screen.getByRole('textbox', { name: 'To' }), 'grad');
    await vi.advanceTimersByTimeAsync(400);
    expect(searchSignal(0).aborted).toBe(false);
    unmount();
    expect(searchSignal(0).aborted).toBe(true);
  });

  it('says Search unavailable when the search fails', async () => {
    mockFetch({ 'searchbox/forward': FAIL });
    const { user } = setup();
    await user.type(screen.getByRole('textbox', { name: 'To' }), 'kolodvor');
    await vi.advanceTimersByTimeAsync(400);
    expect(await screen.findByText('Address search failed. Station names still work.')).toBeInTheDocument();
  });

  it('does not report an aborted search as unavailable when the user returns to its query', async () => {
    hangingFetch();
    const { user } = setup();
    const to = screen.getByRole('textbox', { name: 'To' });
    await user.type(to, 'grad');
    await vi.advanceTimersByTimeAsync(400); // request in flight
    await user.type(to, 'x'); // supersedes (aborts) it
    await act(() => vi.advanceTimersByTimeAsync(0)); // let any rejection and its state update land
    await user.type(to, '{Backspace}'); // back to the aborted query
    await act(() => vi.advanceTimersByTimeAsync(0)); // let any rejection and its state update land
    expect(screen.queryByText('Address search failed. Station names still work.')).not.toBeInTheDocument();
  });

  it('rejects a chosen station outside Ljubljana with a notice', async () => {
    const kranj = { id: '9', name: 'KRANJ GLAVNI TRG', lat: 46.2389, lon: 14.3558, capacity: 10 };
    const { props, user } = setup({ stations: [kranj] });
    await user.type(screen.getByRole('textbox', { name: 'To' }), 'kranj');
    await user.click(screen.getByRole('option', { name: /Kranj Glavni Trg/ }));
    expect(props.onNotice).toHaveBeenCalledWith(OUTSIDE_NOTICE);
    expect(props.onInputs).not.toHaveBeenCalled();
  });

  it('My location inside Ljubljana sets From', async () => {
    stubGeolocation(14.5, 46.05);
    const { props, user } = setup();
    await user.click(screen.getByRole('textbox', { name: 'From' }));
    await user.click(screen.getByRole('option', { name: 'My location' }));
    expect(applied(props)).toEqual(expect.objectContaining({ from: { name: 'My location', detail: '', at: { lon: 14.5, lat: 46.05 } } }));
  });

  it('My location outside Ljubljana shows a notice and sets nothing', async () => {
    stubGeolocation(14.3558, 46.2389); // Kranj
    const { props, user } = setup();
    await user.click(screen.getByRole('textbox', { name: 'From' }));
    await user.click(screen.getByRole('option', { name: 'My location' }));
    expect(props.onNotice).toHaveBeenCalledWith("You're outside Ljubljana. Choose a start on the map.");
    expect(props.onInputs).not.toHaveBeenCalled();
  });

  it.each([
    ['access is denied', { code: 1 }, 'Location access is off. Allow it, or choose on map.'],
    ['the fix fails', { code: 2 }, "Couldn't get your location. Try again, or choose on map."],
  ])('My location failure says what to do when %s', async (_case, error, notice) => {
    vi.stubGlobal('navigator', {
      geolocation: {
        getCurrentPosition: (_ok: PositionCallback, fail: PositionErrorCallback) => fail(error as GeolocationPositionError),
      },
    });
    const { props, user } = setup();
    await user.click(screen.getByRole('textbox', { name: 'From' }));
    await user.click(screen.getByRole('option', { name: 'My location' }));
    expect(props.onNotice).toHaveBeenCalledWith(notice);
    expect(props.onInputs).not.toHaveBeenCalled();
  });

  it('My location without geolocation support points to the map', async () => {
    vi.stubGlobal('navigator', {});
    const { props, user } = setup();
    await user.click(screen.getByRole('textbox', { name: 'From' }));
    await user.click(screen.getByRole('option', { name: 'My location' }));
    expect(props.onNotice).toHaveBeenCalledWith("This browser can't share your location. Choose on map instead.");
  });

  it('words the map-pick hint for the pointer: Tap on phones', () => {
    setup({ collapsible: true, open: true, pickTarget: 'to' });
    expect(screen.getByText('Tap the map to set the destination')).toBeInTheDocument();
  });

  it('clearing the field clears the place', async () => {
    const { props, user } = setup({ inputs: { ...EMPTY, to: place('Office') } });
    await user.clear(screen.getByRole('textbox', { name: 'To' }));
    expect(applied(props)).toEqual(expect.objectContaining({ to: null }));
  });

  it('Arrive by and Risky update the inputs and reflect the current state', async () => {
    const { props, user } = setup();
    expect(screen.getByRole('button', { name: 'Leave at' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Safe' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'Arrive by' }));
    expect(applied(props)).toEqual({ ...EMPTY, timeMode: 'arrive' });
    await user.click(screen.getByRole('button', { name: 'Risky' }));
    expect(applied(props)).toEqual({ ...EMPTY, risk: 'risky' });
  });

  it('has no day or time fields of its own: the availability panel picks them', () => {
    setup();
    expect(screen.queryByLabelText('Time')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Date')).not.toBeInTheDocument();
  });

  it('Swap exchanges From and To', async () => {
    const from = place('A');
    const to = place('B');
    const { props, user } = setup({ inputs: { ...EMPTY, from, to } });
    await user.click(screen.getByRole('button', { name: 'Swap start and destination' }));
    expect(applied(props)).toEqual({ ...EMPTY, from: to, to: from });
  });

  describe('a location fix that arrives late', () => {
    /** A geolocation whose answer is delivered by the test. */
    function deferredGeolocation() {
      let deliver: PositionCallback | undefined;
      vi.stubGlobal('navigator', { geolocation: { getCurrentPosition: (ok: PositionCallback) => (deliver = ok) } });
      return () => act(() => deliver!({ coords: { longitude: 14.5, latitude: 46.05 } } as GeolocationPosition));
    }

    /** TripSearch holding its own inputs, like App does; Close trip clears the places. */
    function Stateful() {
      const [inputs, setInputs] = useState(EMPTY);
      return (
        <TripSearch
          inputs={inputs}
          onInputs={setInputs}
          open
          onOpen={vi.fn()}
          onClose={() => setInputs((prev) => ({ ...prev, from: null, to: null }))}
          collapsible={false}
          pickTarget={null}
          onPickTarget={vi.fn()}
          stations={META.stations}
          token="tok"
          onNotice={vi.fn()}
        />
      );
    }

    const tapMyLocation = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click(screen.getByRole('textbox', { name: 'From' }));
      await user.click(screen.getByRole('option', { name: 'My location' }));
    };

    it('does not overwrite what was edited meanwhile', async () => {
      const deliver = deferredGeolocation();
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });
      render(<Stateful />);
      await tapMyLocation(user);
      await user.click(screen.getByRole('button', { name: 'Arrive by' }));
      await user.type(screen.getByRole('textbox', { name: 'To' }), 'kongres');
      await user.click(screen.getByRole('option', { name: /Kongresni/ }));
      deliver();
      expect(screen.getByRole('textbox', { name: 'From' })).toHaveValue('My location');
      expect(screen.getByRole('textbox', { name: 'To' })).toHaveValue('Kongresni Trg-Šubičeva Ulica');
      expect(screen.getByRole('button', { name: 'Arrive by' })).toHaveAttribute('aria-pressed', 'true');
    });

    it('is ignored once the trip was closed', async () => {
      const deliver = deferredGeolocation();
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });
      render(<Stateful />);
      await tapMyLocation(user);
      await user.click(screen.getByRole('button', { name: 'Close trip' }));
      deliver();
      expect(screen.getByRole('textbox', { name: 'From' })).toHaveValue('');
    });

    it('is ignored once the field is gone', async () => {
      const deliver = deferredGeolocation();
      const { props, user, unmount } = setup();
      await tapMyLocation(user);
      unmount();
      deliver();
      expect(props.onInputs).not.toHaveBeenCalled();
    });

    it('is ignored once another place was chosen for the field', async () => {
      const deliver = deferredGeolocation();
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });
      render(<Stateful />);
      await tapMyLocation(user);
      await user.type(screen.getByRole('textbox', { name: 'From' }), 'kongres');
      await user.click(screen.getByRole('option', { name: /Kongresni/ }));
      deliver();
      expect(screen.getByRole('textbox', { name: 'From' })).toHaveValue('Kongresni Trg-Šubičeva Ulica');
    });
  });
});
