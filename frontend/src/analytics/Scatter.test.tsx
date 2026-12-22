import { act, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { CHART_W } from './chart';
import { RainChart } from './RainChart';
import { Scatter, type ScatterPoint } from './Scatter';
import { TemperatureChart } from './TemperatureChart';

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
  const pointer = (type: 'pointerMove' | 'pointerOut' | 'pointerDown' | 'pointerCancel', x = 0, y = 0, pointerType = 'mouse') => {
    const event = createEvent[type](svg);
    Object.defineProperties(event, { clientX: { value: x }, clientY: { value: y }, pointerType: { value: pointerType } });
    fireEvent(svg, event);
  };
  const tip = () => screen.queryByTestId('chart-tip');
  return { container, pointer, tip };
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

  it('shows the figures of the dot the keyboard is on, and puts them away on Escape or on leaving', () => {
    const { tip } = setup();
    act(() => screen.getByRole('button', { name: 'first' }).focus());
    expect(tip()).toHaveTextContent('first');
    fireEvent.keyDown(screen.getByRole('button', { name: 'first' }), { key: 'ArrowRight' });
    expect(tip()).toHaveTextContent('high');
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(tip()).toBeNull();
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect(tip()).toHaveTextContent('low');
    act(() => (document.activeElement as HTMLElement).blur());
    expect(tip()).toBeNull();
  });

  it('marks a dot as picked only while its figures show', () => {
    const { container, pointer } = setup();
    const open = () => container.querySelector('.a-tipped')!.classList.contains('a-open');
    expect(open()).toBe(false);
    pointer('pointerMove', 100, 80);
    expect(open()).toBe(true);
    pointer('pointerOut');
    expect(open()).toBe(false);
  });

  it('drops the figures when a touch turns into scrolling', () => {
    const { pointer, tip } = setup();
    pointer('pointerDown', 100, 80, 'touch');
    pointer('pointerCancel', 0, 0, 'touch');
    expect(tip()).toBeNull();
  });

  it('puts the figures under a dot near the top, and over a lower one', () => {
    const { pointer, tip } = setup();
    pointer('pointerMove', 400, 20);
    expect(tip()!.style.transform).toMatch(/, 10px\)$/);
    pointer('pointerMove', 404, 140);
    expect(tip()!.style.transform).toContain('calc(-100% - 10px)');
  });
});

const dotPlaces = (container: HTMLElement) =>
  [...container.querySelectorAll('.a-day .a-dot')].map((d) => Number(d.getAttribute('x1')));

describe('RainChart', () => {
  const day = (date: string, rain: number) => ({ date, rain, pickups: 900, usual: 1000, change: -0.1 });

  it('gives the dry days their own stretch before the rain scale', () => {
    const { container } = render(
      <RainChart days={[day('2026-10-05', 0), day('2026-10-06', 0.1), day('2026-10-07', 0.2), day('2026-10-08', 30)]} />,
    );
    const [a, b, drizzle, heavy] = dotPlaces(container);
    const split = Number(container.querySelector('.a-split')!.getAttribute('x1'));
    expect(b).toBeGreaterThan(a);
    expect(b).toBeLessThan(split);
    expect(drizzle).toBeGreaterThan(split);
    expect(heavy).toBe(CHART_W);
    expect([...container.querySelectorAll('.a-xaxis span')].map((l) => l.textContent)).toEqual([
      'Dry', '2', '5', '10', '20', '30',
    ]);
  });
});

describe('TemperatureChart', () => {
  it('marks the pickups axis in round thousands', () => {
    const { container } = render(
      <TemperatureChart
        days={[{ date: '2026-10-05', temp: -2, pickups: 1800 }, { date: '2026-10-06', temp: 17, pickups: 4321 }]}
        line={[]}
      />,
    );
    expect([...container.querySelectorAll('.a-ticks span')].map((t) => t.textContent)).toEqual([
      '4,000', '3,000', '2,000', '1,000', '0',
    ]);
  });
});
