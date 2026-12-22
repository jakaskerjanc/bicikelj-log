import { createEvent, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { HourChart } from './HourChart';
import { TrendChart } from './TrendChart';

const bars = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17'].map((date, i) => ({
  from: date, to: date, pickups: 1000 + i, partial: false,
}));
const weather = bars.map((_, i) => ({ rain: i, temp: 5 + i }));

/** Moves a mouse over the chart drawn by `svg`, which is 960 by 160 at the page's corner. */
function move(svg: Element, x: number) {
  (svg as SVGSVGElement).getBoundingClientRect = () => ({ left: 0, top: 0, width: 960, height: 160 }) as DOMRect;
  for (const type of ['pointerOver', 'pointerMove'] as const) {
    // the column under the pointer picks itself; strips have no columns
    const columns = svg.querySelectorAll('[role="button"]');
    const target = columns[Math.floor((x / 960) * columns.length)] ?? svg;
    const event = createEvent[type](target);
    Object.defineProperties(event, { clientX: { value: x }, clientY: { value: 50 }, pointerType: { value: 'mouse' } });
    fireEvent(target, event);
  }
}
function leave(svg: Element) {
  const event = createEvent.pointerOut(svg);
  Object.defineProperties(event, { pointerType: { value: 'mouse' } });
  fireEvent(svg, event);
}
const tip = () => screen.queryByTestId('chart-tip');

describe('hovering a chart', () => {
  it('shows the day and its figures beside a trend bar, until the mouse leaves', () => {
    const { container } = render(<TrendChart unit="day" bars={bars} recorded={new Set()} weather={weather} />);
    expect(tip()).toBeNull();
    const plot = container.querySelectorAll('svg')[0];
    move(plot, 300);
    expect(tip()).toHaveTextContent('Tue 15 Dec1,001 pickups1.0 mm rain, 6 °C');
    leave(plot);
    expect(tip()).toBeNull();
  });

  it('keeps the box over a strip, and under a bar that reaches the top of its plot', () => {
    const { container } = render(<TrendChart unit="day" bars={bars} recorded={new Set()} weather={weather} />);
    const [plot, rain] = container.querySelectorAll('svg');
    move(plot, 300);
    expect(tip()!.style.transform).toMatch(/, 10px\)$/);
    leave(plot);
    move(rain, 300);
    expect(tip()!.style.transform).toContain('calc(-100% - 10px)');
  });

  it('shows the rain and the temperature of a day on their strips', () => {
    const { container } = render(<TrendChart unit="day" bars={bars} recorded={new Set()} weather={weather} />);
    const [, rain, temperature] = container.querySelectorAll('svg');
    move(rain, 700);
    expect(tip()).toHaveTextContent('Wed 16 Dec2.0 mm rain');
    leave(rain);
    move(temperature, 900);
    expect(tip()).toHaveTextContent('Thu 17 Dec8 °C');
  });

  it('shows both lines of an hour', () => {
    const hourly = (n: number) => Array.from({ length: 24 }, () => n);
    const { container } = render(<HourChart weekday={hourly(200)} off={hourly(90)} />);
    move(container.querySelector('svg')!, 500);
    expect(tip()).toHaveTextContent('12:00Weekdays 200Weekends & holidays 90');
  });

  it('closes a tapped box when something else is tapped', () => {
    const { container } = render(<TrendChart unit="day" bars={bars} recorded={new Set()} weather={weather} />);
    const [plot] = container.querySelectorAll('svg');
    move(plot, 300);
    fireEvent.pointerDown(plot);
    expect(tip()).not.toBeNull();
    fireEvent.pointerDown(document.body);
    expect(tip()).toBeNull();
  });
});
