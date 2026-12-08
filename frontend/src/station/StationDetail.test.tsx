import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { META, makeProfile, series, stationSeries } from '../test/fixtures';
import { BottomSheet } from './BottomSheet';
import { DayChart } from './DayChart';
import { StationDetail } from './StationDetail';

const station = META.stations[0];

function bars() {
  return screen.getAllByRole('button').filter((b) => b.classList.contains('bar-hit'));
}

describe('StationDetail', () => {
  it('bikes mode: title-cased name, typical bikes, chance empty, capacity', () => {
    render(<StationDetail station={station} profile={makeProfile('mon')} slot={36} mode="bikes" compact={false} onSlot={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Prešernov Trg-Petkovškovo Nabrežje' })).toBeInTheDocument();
    expect(screen.getByText(/Typically/)).toHaveTextContent('Typically 5 bikes · 5 % chance empty');
    expect(screen.getByText('Capacity 20')).toBeInTheDocument();
  });

  it('docks mode: typical free docks and chance full', () => {
    render(<StationDetail station={station} profile={makeProfile('mon')} slot={36} mode="docks" compact={false} onSlot={vi.fn()} />);
    expect(screen.getByText(/Typically/)).toHaveTextContent('Typically 15 free docks · 2 % chance full');
  });

  it('rounds the typical count', () => {
    const profile = makeProfile('mon', { stations: { '1': stationSeries({ bikes: series(6.6) }) } });
    render(<StationDetail station={station} profile={profile} slot={0} mode="bikes" compact={false} onSlot={vi.fn()} />);
    expect(screen.getByText(/Typically/)).toHaveTextContent('Typically 7 bikes');
  });

  it('station missing from profile shows no data', () => {
    const profile = makeProfile('mon', { stations: {} });
    render(<StationDetail station={station} profile={profile} slot={36} mode="bikes" compact={false} onSlot={vi.fn()} />);
    expect(screen.getByText('No typical data for this time')).toBeInTheDocument();
    expect(bars()).toHaveLength(96);
  });

  it('live mode: adds the live bikes and free docks above the typical line', () => {
    const live = { bikes: 3, docks: 17, renting: true, returning: true };
    render(<StationDetail station={station} profile={makeProfile('mon')} slot={36} mode="bikes" compact={false} onSlot={vi.fn()} live={live} />);
    expect(screen.getByText(/Right now/)).toHaveTextContent('Right now 3 bikes · 17 free docks');
    expect(screen.getByText(/Typically/)).toBeInTheDocument();
  });

  it('live mode: a station that is not renting shows 0 bikes and says so', () => {
    const live = { bikes: 3, docks: 17, renting: false, returning: true };
    render(<StationDetail station={station} profile={makeProfile('mon')} slot={36} mode="bikes" compact={false} onSlot={vi.fn()} live={live} />);
    expect(screen.getByText(/Right now/)).toHaveTextContent('Right now 0 bikes · 17 free docks · not renting');
  });

  it('live mode: a station missing from the feed says No live data', () => {
    render(<StationDetail station={station} profile={makeProfile('mon')} slot={36} mode="bikes" compact={false} onSlot={vi.fn()} live={null} />);
    expect(screen.getByText('No live data for this station')).toBeInTheDocument();
  });
});

describe('DayChart', () => {
  type ChartProps = Parameters<typeof DayChart>[0];
  function renderChart(props: Partial<ChartProps> = {}) {
    const onSelect = vi.fn();
    render(
      <DayChart
        counts={series(5)}
        chances={series(0.2)}
        capacity={20}
        mode="bikes"
        slot={36}
        compact={false}
        onSelect={onSelect}
        {...props}
      />,
    );
    return onSelect;
  }
  function barHeight(name: string) {
    return Number(screen.getByRole('button', { name }).querySelector('.bar')!.getAttribute('height'));
  }

  it('desktop: 96 bars, selected slot marked, click selects that slot', async () => {
    const onSelect = renderChart();
    expect(bars()).toHaveLength(96);
    expect(screen.getByRole('button', { name: '9:00 AM: 5 bikes, 20 % chance empty' })).toHaveAttribute('aria-current', 'true');
    await userEvent.click(screen.getByRole('button', { name: '5:15 PM: 5 bikes, 20 % chance empty' }));
    expect(onSelect).toHaveBeenCalledWith(69);
  });

  it('compact: 48 half-hour bars, click selects the first slot of the half hour', async () => {
    const onSelect = renderChart({ slot: 37, compact: true });
    expect(bars()).toHaveLength(48);
    expect(screen.getByRole('button', { name: '9:00 AM: 5 bikes, 20 % chance empty' })).toHaveAttribute('aria-current', 'true');
    await userEvent.click(screen.getByRole('button', { name: '8:30 PM: 5 bikes, 20 % chance empty' }));
    expect(onSelect).toHaveBeenCalledWith(82);
  });

  it('compact highlights the last half hour at slot 95', () => {
    renderChart({ slot: 95, compact: true });
    expect(screen.getByRole('button', { name: '11:30 PM: 5 bikes, 20 % chance empty' })).toHaveAttribute('aria-current', 'true');
  });

  it('bar height is the typical count as a share of capacity: more bikes, taller bar', () => {
    const counts = series(5);
    counts[0] = 20;
    counts[1] = 0;
    counts[2] = 30; // above capacity: clamped
    renderChart({ counts });
    const full = barHeight('12:00 AM: 20 bikes, 20 % chance empty');
    expect(barHeight('12:30 AM: 30 bikes, 20 % chance empty')).toBe(full);
    expect(barHeight('12:45 AM: 5 bikes, 20 % chance empty')).toBeCloseTo(full / 4);
    const empty = barHeight('12:15 AM: 0 bikes, 20 % chance empty');
    expect(empty).toBeGreaterThan(0); // a stub stays visible and clickable
    expect(empty).toBeLessThan(full / 4);
  });

  it('docks mode labels free docks and chance full', () => {
    renderChart({ counts: series(15), chances: series(0.02), mode: 'docks' });
    expect(screen.getByRole('button', { name: '9:00 AM: 15 free docks, 2 % chance full' })).toBeInTheDocument();
  });

  it('bars are keyboard selectable with Enter and Space', async () => {
    const onSelect = renderChart({ slot: 0 });
    screen.getByRole('button', { name: '9:00 AM: 5 bikes, 20 % chance empty' }).focus();
    await userEvent.keyboard('{Enter}');
    expect(onSelect).toHaveBeenLastCalledWith(36);
    screen.getByRole('button', { name: '9:15 AM: 5 bikes, 20 % chance empty' }).focus();
    await userEvent.keyboard(' ');
    expect(onSelect).toHaveBeenLastCalledWith(37);
  });

  it('null slots are labelled no data', () => {
    renderChart({ counts: series(null), chances: series(null), slot: 0 });
    expect(screen.getByRole('button', { name: '12:00 AM: no data' })).toBeInTheDocument();
  });
});

describe('BottomSheet', () => {
  it('closes from the close button', async () => {
    const onClose = vi.fn();
    render(<BottomSheet onClose={onClose}>content</BottomSheet>);
    const sheet = screen.getByRole('dialog', { name: 'Station details' });
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('closes on a downward swipe of the handle, not on a small drag', () => {
    const onClose = vi.fn();
    const { container } = render(<BottomSheet onClose={onClose}>content</BottomSheet>);
    const handle = container.querySelector('.sheet-handle')!;
    fireEvent.pointerDown(handle, { clientY: 100 });
    fireEvent.pointerUp(handle, { clientY: 120 });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.pointerDown(handle, { clientY: 100 });
    fireEvent.pointerUp(handle, { clientY: 200 });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('StationDetail spread and confidence', () => {
  it('shows the usual range when the profile has one', () => {
    const profile = makeProfile('mon', {
      stations: { '1': stationSeries({ bikes_p10: series(3), bikes_p90: series(11), docks_p10: series(8), docks_p90: series(16) }) },
    });
    const { rerender } = render(
      <StationDetail station={station} profile={profile} slot={36} mode="bikes" compact={false} onSlot={vi.fn()} />,
    );
    expect(screen.getByText('Usually 3–11 bikes')).toBeInTheDocument();
    rerender(<StationDetail station={station} profile={profile} slot={36} mode="docks" compact={false} onSlot={vi.fn()} />);
    expect(screen.getByText('Usually 8–16 free docks')).toBeInTheDocument();
  });

  it('says "usually N" when the range is a single number', () => {
    const profile = makeProfile('mon', { stations: { '1': stationSeries({ bikes_p10: series(0), bikes_p90: series(0) }) } });
    render(<StationDetail station={station} profile={profile} slot={36} mode="bikes" compact={false} onSlot={vi.fn()} />);
    expect(screen.getByText('Usually 0 bikes')).toBeInTheDocument();
  });

  it('shows no range for an older profile without one', () => {
    render(<StationDetail station={station} profile={makeProfile('mon')} slot={36} mode="bikes" compact={false} onSlot={vi.fn()} />);
    expect(screen.queryByText(/Usually/)).not.toBeInTheDocument();
  });

  it('flags a new or reinstated station as having limited data', () => {
    render(
      <StationDetail station={{ ...station, lowConfidence: true }} profile={makeProfile('mon')} slot={36} mode="bikes" compact={false} onSlot={vi.fn()} />,
    );
    expect(screen.getByText('Limited data for this station')).toBeInTheDocument();
  });
});
