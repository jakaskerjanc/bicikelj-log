import { createEvent, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { axisTicks, Columns, Plot } from './chart';
import { makeDays } from './testData';

const dates = (from: string, to: string) => makeDays(from, to).map((d) => d.date);

describe('axisTicks', () => {
  it('labels every bar of a short run', () => {
    expect(axisTicks(dates('2026-12-15', '2026-12-21'), 'day', 8)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('labels Mondays in a longer daily range, thinned to fit', () => {
    const range = dates('2026-11-24', '2026-12-21'); // Mondays: 30 Nov, 7, 14, 21 Dec
    expect(axisTicks(range, 'day', 8)).toEqual([6, 13, 20, 27]);
    expect(axisTicks(range, 'day', 2)).toEqual([6, 20]);
  });

  it('thins weekly bars evenly', () => {
    expect(axisTicks(dates('2026-12-01', '2026-12-10'), 'week', 4)).toEqual([0, 3, 6, 9]);
  });
});

function Demo() {
  const [active, setActive] = useState(0);
  return (
    <Plot ticks={[10, 5, 0]}>
      <Columns label="Items" count={4} active={active} onPick={setActive} name={(i) => `item ${i}`} />
      <text>{`picked ${active}`}</text>
    </Plot>
  );
}

describe('Columns', () => {
  it('follows a finger dragged across the plot', () => {
    const { container } = render(<Demo />);
    const svg = container.querySelector('svg')!;
    svg.getBoundingClientRect = () => ({ left: 100, width: 400 }) as DOMRect;
    // the touch stays with the column it started on
    const first = screen.getByRole('button', { name: 'item 0' });
    const drag = (clientX: number, pointerType = 'touch') => {
      const event = createEvent.pointerMove(first);
      Object.defineProperties(event, { clientX: { value: clientX }, pointerType: { value: pointerType } });
      fireEvent(first, event);
    };

    drag(350);
    expect(screen.getByText('picked 2')).toBeInTheDocument();
    drag(900);
    expect(screen.getByText('picked 3')).toBeInTheDocument();
    // a mouse already picks the column it enters
    drag(110, 'mouse');
    expect(screen.getByText('picked 3')).toBeInTheDocument();
  });

  it('scrubs by where each column is when they are not equally wide', () => {
    let picked = -1;
    const slot = (i: number) => [{ x: 0, width: 720 }, { x: 720, width: 120 }, { x: 840, width: 120 }][i];
    const { container } = render(
      <Plot ticks={[10, 5, 0]}>
        <Columns label="Uneven" count={3} active={0} onPick={(i) => (picked = i)} name={(i) => `item ${i}`} slot={slot} />
      </Plot>,
    );
    container.querySelector('svg')!.getBoundingClientRect = () => ({ left: 0, width: 960 }) as DOMRect;
    const first = screen.getByRole('button', { name: 'item 0' });
    const event = createEvent.pointerMove(first);
    Object.defineProperties(event, { clientX: { value: 700 }, pointerType: { value: 'touch' } });
    fireEvent(first, event);
    expect(picked).toBe(0);
  });
});
