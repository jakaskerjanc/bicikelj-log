// A dot per day. A mouse or finger picks the dot nearest to it and shows its figures beside it; the
// columns underneath carry the keyboard.

import { useState, type PointerEvent, type ReactNode } from 'react';
import { CHART_H, CHART_W, Columns, Dot, Plot } from './chart';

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
  const [shown, setShown] = useState(false);
  const found = points.findIndex((p) => p.id === active);
  const index = found < 0 ? points.length - 1 : found;
  const at = points[index];
  // Each column runs from halfway to the dot before it to halfway to the next.
  const edge = (i: number) => (i <= 0 ? 0 : i >= points.length ? CHART_W : (points[i - 1].x + points[i].x) / 2);

  const point = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.querySelector('svg')?.getBoundingClientRect();
    if (!box?.width) return;
    let nearest: ScatterPoint | null = null;
    let best = REACH;
    for (const p of points) {
      const distance = Math.hypot(
        (p.x / CHART_W) * box.width - (e.clientX - box.left),
        (p.y / CHART_H) * box.height - (e.clientY - box.top),
      );
      if (distance <= best) [nearest, best] = [p, distance];
    }
    if (nearest) onPick(nearest.id);
    setShown(nearest !== null);
  };

  return (
    <div
      className="a-scatter-plot"
      onPointerMove={point}
      onPointerDown={point}
      // A finger leaves as soon as it is lifted, so what it picked stays up.
      onPointerLeave={(e) => e.pointerType === 'mouse' && setShown(false)}
      onBlur={() => setShown(false)}
    >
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
        <Dot x={at.x} y={at.y} color="#1b2e35" />
      </Plot>
      {shown && (
        <div className="a-tip-area" aria-hidden="true">
          {/* Shifted by its own width in step with its place, so it never leaves the plot. */}
          <div
            className="a-tip"
            data-testid="dot-tip"
            style={{
              left: `${(at.x / CHART_W) * 100}%`,
              top: `${(at.y / CHART_H) * 100}%`,
              transform: `translate(-${(at.x / CHART_W) * 100}%, calc(-100% - 10px))`,
            }}
          >
            {at.tip.map((line) => (
              <span key={line}>{line}</span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
