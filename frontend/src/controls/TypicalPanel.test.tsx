import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { TypicalPanel, type TypicalPanelProps } from './TypicalPanel';

function setup(overrides: Partial<TypicalPanelProps> = {}) {
  const props: TypicalPanelProps = {
    day: 'mon',
    slot: 36,
    mode: 'bikes',
    onDay: vi.fn(),
    onSlot: vi.fn(),
    onMode: vi.fn(),
    status: 'ready',
    daysUsed: 4.2,
    onRetry: vi.fn(),
    onView: vi.fn(),
    ...overrides,
  };
  render(<TypicalPanel {...props} />);
  return props;
}

describe('TypicalPanel', () => {
  it('shows the day and time label', () => {
    setup();
    expect(screen.getByText('Monday, 9:00 AM')).toBeInTheDocument();
  });

  it('day chips read Mo Tu We Th Fr Sa Su, Monday first, with the current day pressed', () => {
    setup();
    const chips = screen.getAllByRole('button').filter((b) => b.classList.contains('chip'));
    expect(chips.map((c) => c.textContent).join(' ')).toBe('Mo Tu We Th Fr Sa Su');
    expect(screen.getByRole('button', { name: 'Monday' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Sunday' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('clicking a chip selects that day', async () => {
    const props = setup();
    await userEvent.click(screen.getByRole('button', { name: 'Wednesday' }));
    expect(props.onDay).toHaveBeenCalledWith('wed');
  });

  it('moving the slider reports the slot as a number', () => {
    const props = setup();
    fireEvent.change(screen.getByRole('slider', { name: 'Time of day' }), { target: { value: '40' } });
    expect(props.onSlot).toHaveBeenCalledWith(40);
  });

  it('the mode toggle switches mode and the legend word follows the mode', async () => {
    const props = setup();
    expect(screen.getByText('Empty')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Docks' }));
    expect(props.onMode).toHaveBeenCalledWith('docks');
  });

  it('legend says Full in docks mode', () => {
    setup({ mode: 'docks' });
    expect(screen.getByText('Full')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Docks' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows Limited data only when days_used < 2', () => {
    setup({ daysUsed: 1.4 });
    expect(screen.getByText('Limited data')).toBeInTheDocument();
  });

  it('hides Limited data at exactly 2 days', () => {
    setup({ daysUsed: 2 });
    expect(screen.queryByText('Limited data')).not.toBeInTheDocument();
  });

  it('shows a loading indicator while loading', () => {
    setup({ status: 'loading', daysUsed: null });
    expect(screen.getByRole('status', { name: 'Loading data' })).toBeInTheDocument();
  });

  it('shows an error with Retry', async () => {
    const props = setup({ status: 'error', daysUsed: null });
    expect(screen.getByRole('alert')).toHaveTextContent("Couldn't load availability.");
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(props.onRetry).toHaveBeenCalled();
  });

  it('drops the legend while the data has failed: nothing on the map is coloured', () => {
    setup({ status: 'error', daysUsed: null });
    expect(screen.queryByText('Available')).not.toBeInTheDocument();
  });

  it('puts the legend at the end of the time row', () => {
    setup();
    expect(screen.getByText('Available')).toBeInTheDocument();
    expect(screen.getByText('Empty')).toBeInTheDocument();
  });

  describe('live mode', () => {
    const ready = { status: 'ready' as const, updatedAt: new Date('2026-12-05T21:30:00Z'), stale: false, onRetry: vi.fn() };

    it('Typical is pressed by default; Live turns live mode on', async () => {
      const props = setup();
      expect(screen.getByRole('group', { name: 'Availability' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Typical' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('button', { name: 'Live' })).toHaveAttribute('aria-pressed', 'false');
      await userEvent.click(screen.getByRole('button', { name: 'Live' }));
      expect(props.onView).toHaveBeenCalledWith('live');
    });

    it('swaps the day and time picker for the feed time and a count legend, and Typical turns it off', async () => {
      const props = setup({ live: ready });
      expect(screen.getByRole('region', { name: 'Live availability' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Live availability' })).toBeInTheDocument();
      expect(screen.queryByRole('slider')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Monday' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Docks' })).toBeInTheDocument();
      expect(screen.getByText('Updated 10:30 PM')).toBeInTheDocument();
      expect(screen.getByText('5+ bikes')).toBeInTheDocument();
      expect(screen.getByText('None')).toBeInTheDocument();
      expect(screen.queryByText('Empty')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Live' })).toHaveAttribute('aria-pressed', 'true');
      await userEvent.click(screen.getByRole('button', { name: 'Typical' }));
      expect(props.onView).toHaveBeenCalledWith('typical');
    });

    it('the count legend follows docks mode', () => {
      setup({ live: ready, mode: 'docks' });
      expect(screen.getByText('5+ docks')).toBeInTheDocument();
    });

    it('shows loading until the first answer', () => {
      setup({ live: { status: 'loading', updatedAt: null, stale: false, onRetry: vi.fn() } });
      expect(screen.getByRole('status', { name: 'Loading live data' })).toBeInTheDocument();
    });

    it('a failed live load shows Retry', async () => {
      const onRetry = vi.fn();
      setup({ live: { status: 'error', updatedAt: null, stale: false, onRetry } });
      expect(screen.getByRole('alert')).toHaveTextContent("Couldn't load live data.");
      await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
      expect(onRetry).toHaveBeenCalled();
    });

    it('a failed refresh says how old the data on the map is', () => {
      setup({ live: { ...ready, status: 'error' } });
      expect(screen.getByRole('alert')).toHaveTextContent("Couldn't refresh · data from 10:30 PM");
      expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    });

    it('flags stale data', () => {
      setup({ live: { ...ready, stale: true } });
      expect(screen.getByRole('alert')).toHaveTextContent('May be out of date · updated 10:30 PM');
      expect(screen.queryByText('Updated 10:30 PM')).not.toBeInTheDocument();
    });

    it('as the trip picker it has no switches and no legend', () => {
      setup({ tripLabel: 'Leave at Monday, 9:00 AM' });
      expect(screen.queryByRole('group', { name: 'Availability' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Docks' })).not.toBeInTheDocument();
      expect(screen.queryByText('Empty')).not.toBeInTheDocument();
    });
  });
});
