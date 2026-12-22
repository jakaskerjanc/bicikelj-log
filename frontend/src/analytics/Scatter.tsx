// A dot per day. A mouse or finger picks the dot nearest to it, the keyboard steps through the columns
// underneath, and either way the dot's figures show beside it.

import type { ReactNode } from 'react';
import { CHART_H, CHART_W, Columns, Dot, Plot } from './chart';
import { ChartTip } from './ChartTip';

const COLOR = '#0f7a5a';
/** How far from a dot, in screen pixels, a pointer still picks it. */
const REACH = 24;

export interface ScatterPoint {
  id: string;
  /** In the plot's own coordinates, CHART_W by CHART_H. */
  x: number;
  y: number;
  /** The dot's figures as one sentence, and as the lines shown beside it. */
  name: string;
  tip: string[];
}

interface ScatterProps {
  label: string;
  /** Sorted by x. */
  points: ScatterPoint[];
  active: string;
  onPick: (id: string) => void;
  ticks: number[];
  top?: number;
  /** Drawn over the dots. */
  children?: ReactNode;
}

export function Scatter({ label, points, active, onPick, ticks, top, children }: ScatterProps) {
  const found = points.findIndex((p) => p.id === active);
  const index = found < 0 ? points.length - 1 : found;
  const at = points[index];
  // Each column runs from halfway to the dot before it to halfway to the next.
  const edge = (i: number) => (i <= 0 ? 0 : i >= points.length ? CHART_W : (points[i - 1].x + points[i].x) / 2);

  const point = (x: number, y: number, width: number, height: number) => {
    let nearest: ScatterPoint | null = null;
    let best = REACH;
    for (const p of points) {
      const distance = Math.hypot((p.x / CHART_W) * width - x, (p.y / CHART_H) * height - y);
      if (distance <= best) [nearest, best] = [p, distance];
    }
    if (nearest) onPick(nearest.id);
    return nearest !== null;
  };

  return (
    <ChartTip className="a-scatter-plot" x={at.x / CHART_W} y={at.y / CHART_H} lines={at.tip} onPoint={point}>
      <Plot ticks={ticks} top={top}>
        <Columns
          label={label}
          count={points.length}
          active={index}
          onPick={(i) => onPick(points[i].id)}
          name={(i) => points[i].name}
          slot={(i) => ({ x: edge(i), width: edge(i + 1) - edge(i) })}
        />
        {points.map((p) => (
          <g key={p.id} className="a-day">
            <Dot x={p.x} y={p.y} color={COLOR} />
          </g>
        ))}
        {children}
        {/* Marked only while its figures show, with a ring when the keyboard is there. */}
        <g className="a-picked">
          <Dot className="a-ring" x={at.x} y={at.y} color="var(--accent)" />
          <Dot className="a-halo" x={at.x} y={at.y} color="var(--surface-raised)" />
          <Dot x={at.x} y={at.y} color="var(--ink-shell)" />
        </g>
      </Plot>
    </ChartTip>
  );
}
