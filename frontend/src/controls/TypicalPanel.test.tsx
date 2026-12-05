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

  it('day chips read M T W T F S S, Monday first, with the current day pressed', () => {
    setup();
    const chips = screen.getAllByRole('button').filter((b) => b.classList.contains('chip'));
    expect(chips.map((c) => c.textContent).join(' ')).toBe('M T W T F S S');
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
    expect(screen.getByRole('alert')).toHaveTextContent("Couldn't load data.");
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(props.onRetry).toHaveBeenCalled();
  });

  describe('live mode', () => {
    it('has a Live button, off by default, that turns live mode on', async () => {
      const onLive = vi.fn();
      setup({ onLive });
      const button = screen.getByRole('button', { name: 'Live' });
      expect(button).toHaveAttribute('aria-pressed', 'false');
      await userEvent.click(button);
      expect(onLive).toHaveBeenCalledWith(true);
    });

    it('swaps the day and time picker for the feed time, keeps the bikes/docks toggle, and turns off again', async () => {
      const onLive = vi.fn();
      setup({ onLive, live: { status: 'ready', updatedAt: new Date('2026-12-05T21:30:00Z'), onRetry: vi.fn() } });
      expect(screen.getByRole('region', { name: 'Live availability' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Live availability' })).toBeInTheDocument();
      expect(screen.queryByRole('slider')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Monday' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Docks' })).toBeInTheDocument();
      expect(screen.getByText('Updated 10:30 PM')).toBeInTheDocument();
      const button = screen.getByRole('button', { name: 'Live' });
      expect(button).toHaveAttribute('aria-pressed', 'true');
      await userEvent.click(button);
      expect(onLive).toHaveBeenCalledWith(false);
    });

    it('shows loading until the first answer', () => {
      setup({ onLive: vi.fn(), live: { status: 'loading', updatedAt: null, onRetry: vi.fn() } });
      expect(screen.getByRole('status', { name: 'Loading live data' })).toBeInTheDocument();
    });

    it('a failed live load shows Retry', async () => {
      const onRetry = vi.fn();
      setup({ onLive: vi.fn(), live: { status: 'error', updatedAt: null, onRetry } });
      expect(screen.getByRole('alert')).toHaveTextContent("Couldn't load live data.");
      await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
      expect(onRetry).toHaveBeenCalled();
    });

    it('has no Live button while it is the trip picker', () => {
      setup({ onLive: vi.fn(), tripLabel: 'Leave at Monday, 9:00 AM' });
      expect(screen.queryByRole('button', { name: 'Live' })).not.toBeInTheDocument();
    });
  });
});
