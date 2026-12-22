// What the two charts share: a y-axis from 0 with HTML labels, and Enter/Space on SVG buttons.

import type { KeyboardEvent, ReactNode } from 'react';
import { scaleLinear } from '@visx/scale';
import { formatCount } from './format';

/** Internal coordinates; the SVG stretches to the container width, so nothing is measured. */
export const CHART_W = 960;
export const CHART_H = 160;

/** y for a value, on an axis from 0 to a round number at or above `max`. */
export function yAxis(max: number) {
  const scale = scaleLinear({ domain: [0, max || 1], range: [CHART_H, 0], nice: true });
  const top = scale.domain()[1];
  return { y: (value: number) => scale(value) ?? CHART_H, ticks: [top, top / 2, 0] };
}

export function Plot({ ticks, children }: { ticks: number[]; children: ReactNode }) {
  return (
    <div className="a-plot">
      <div className="a-ticks" aria-hidden="true">
        {ticks.map((t) => (
          <span key={t}>{formatCount(t)}</span>
        ))}
      </div>
      <svg viewBox={`0 0 ${CHART_W} ${CHART_H}`} preserveAspectRatio="none">
        <line className="chart-guide" x1={0} y1={0.5} x2={CHART_W} y2={0.5} />
        <line className="chart-guide" x1={0} y1={CHART_H / 2} x2={CHART_W} y2={CHART_H / 2} />
        <line className="chart-base" x1={0} y1={CHART_H - 0.5} x2={CHART_W} y2={CHART_H - 0.5} />
        {children}
      </svg>
    </div>
  );
}

/** Props of a column that shows its figures under the pointer, on focus and on tap. */
export function column(label: string, show: () => void) {
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      show();
    }
  };
  return {
    className: 'a-col',
    role: 'button',
    tabIndex: 0,
    'aria-label': label,
    onPointerEnter: show,
    onFocus: show,
    onClick: show,
    onKeyDown,
  };
}
