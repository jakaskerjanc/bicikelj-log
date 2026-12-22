import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { META } from '../test/fixtures';
import { NetFlow } from './NetFlow';
import type { NetItem } from './NetMap';
import { makeDay, stationDay } from './testData';

const mapped: NetItem[][] = [];
vi.mock('./NetMap', () => ({
  NetMap: ({ items }: { items: NetItem[] }) => {
    mapped.push(items);
    return null;
  },
}));

const stations = new Map(META.stations.map((s) => [s.id, s]));
const at = (hour: number, n: number) => Array.from({ length: 24 }, (_, h) => (h === hour ? n : 0));
const list = (name: string) => within(screen.getByRole('list', { name })).queryAllByRole('listitem').map((li) => li.textContent);

describe('NetFlow', () => {
  it('starts on the morning and swaps the figures for the afternoon', async () => {
    const user = userEvent.setup();
    render(<NetFlow token="pk.test" days={[makeDay('2026-10-05', 'mon')]} stations={stations} />);
    expect(screen.getByRole('region', { name: 'Where bikes go' })).toHaveTextContent(
      'Returns minus pickups. The data has no trips, so this shows where bikes gather, not the routes they took.',
    );
    expect(screen.getByRole('button', { name: 'Morning' })).toHaveAttribute('aria-pressed', 'true');
    expect(list('Gaining bikes')).toEqual([expect.stringContaining('+3.0')]);
    expect(list('Losing bikes')).toEqual([expect.stringContaining('−2.0')]);

    await user.click(screen.getByRole('button', { name: 'Afternoon' }));
    expect(list('Gaining bikes')).toEqual([expect.stringContaining('+1.0')]);
    expect(list('Losing bikes')).toEqual([]);
  });

  it('lists five each way at most, largest first', () => {
    const nets = [6, 5, 4, 3, 2, 1, -1, -2, -3, -4, -5, -6];
    const day = makeDay('2026-10-05', 'mon', {
      stations: Object.fromEntries(
        nets.map((n, i) => [String(i + 1), stationDay(n > 0 ? { returns: at(8, n) } : { pickups: at(8, -n) })]),
      ),
    });
    render(<NetFlow token="pk.test" days={[day]} stations={stations} />);
    expect(list('Gaining bikes').map((t) => t?.slice(-4))).toEqual(['+6.0', '+5.0', '+4.0', '+3.0', '+2.0']);
    expect(list('Losing bikes').map((t) => t?.slice(-4))).toEqual(['−6.0', '−5.0', '−4.0', '−3.0', '−2.0']);
  });

  it('lists a station without coordinates but leaves it off the map', () => {
    const day = makeDay('2026-10-05', 'mon', {
      stations: { '1': stationDay({ returns: at(8, 1) }), '99': stationDay({ returns: at(8, 2) }) },
    });
    render(<NetFlow token="pk.test" days={[day]} stations={stations} />);
    expect(list('Gaining bikes')[0]).toContain('Station 99');
    expect(mapped.at(-1)?.map((i) => i.station.id)).toEqual(['1']);
  });
});
