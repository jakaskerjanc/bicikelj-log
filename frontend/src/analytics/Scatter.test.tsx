import { createEvent, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { Scatter, type ScatterPoint } from './Scatter';

// The second and third dots are close left-to-right but far apart up and down.
const POINTS: ScatterPoint[] = [
  { id: 'a', x: 100, y: 80, name: 'first', tip: ['first', '1 pickup'] },
  { id: 'b', x: 400, y: 20, name: 'high', tip: ['high', '2 pickups'] },
  { id: 'c', x: 404, y: 140, name: 'low', tip: ['low', '3 pickups'] },
];

function Demo() {
  const [picked, setPicked] = useState('a');
  return <Scatter label="Dots" points={POINTS} active={picked} onPick={setPicked} ticks={[10, 5, 0]} />;
}

function setup() {
  const { container } = render(<Demo />);
  const svg = container.querySelector('svg')!;
  svg.getBoundingClientRect = () => ({ left: 0, top: 0, width: 960, height: 160 }) as DOMRect;
  const pointer = (type: 'pointerMove' | 'pointerOut' | 'pointerDown', x = 0, y = 0, pointerType = 'mouse') => {
    const event = createEvent[type](svg);
    Object.defineProperties(event, { clientX: { value: x }, clientY: { value: y }, pointerType: { value: pointerType } });
    fireEvent(svg, event);
  };
  const tip = () => screen.queryByTestId('chart-tip');
  return { pointer, tip };
}

describe('Scatter', () => {
  it('shows the figures of the dot nearest the pointer, until the mouse leaves', () => {
    const { pointer, tip } = setup();
    expect(tip()).toBeNull();
    pointer('pointerMove', 401, 135);
    expect(tip()).toHaveTextContent('low3 pickups');
    pointer('pointerMove', 401, 24);
    expect(tip()).toHaveTextContent('high2 pickups');
    pointer('pointerOut');
    expect(tip()).toBeNull();
    expect(screen.getByRole('button', { name: 'high' })).toHaveAttribute('tabindex', '0');
  });

  it('shows nothing away from every dot', () => {
    const { pointer, tip } = setup();
    pointer('pointerMove', 700, 80);
    expect(tip()).toBeNull();
  });

  it('keeps the figures after a tap', () => {
    const { pointer, tip } = setup();
    pointer('pointerDown', 100, 80, 'touch');
    pointer('pointerOut', 0, 0, 'touch');
    expect(tip()).toHaveTextContent('first');
  });
});
