// What the two charts share: a y-axis from 0 with HTML labels, an x-axis of ticks, and the columns that
// pick which figures are read out, by pointer, finger or keyboard.

import type { KeyboardEvent, PointerEvent, ReactNode } from 'react';
import { scaleLinear } from '@visx/scale';
import { weekdayOf } from '../trip/time';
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

/** `ticks` are the top, middle and bottom of the axis, unless `top` says where the axis ends. */
export function Plot({ ticks, top = ticks[0], children }: { ticks: number[]; top?: number; children: ReactNode }) {
  const at = (tick: number) => 1 - tick / top;
  const lineY = (tick: number) => Math.min(CHART_H - 0.5, Math.max(0.5, at(tick) * CHART_H));
  return (
    <div className="a-plot">
      <div className="a-ticks" aria-hidden="true">
        {ticks.map((t) => (
          <span key={t} style={{ top: `${at(t) * 100}%` }}>
            {formatCount(t)}
          </span>
        ))}
      </div>
      <svg viewBox={`0 0 ${CHART_W} ${CHART_H}`} preserveAspectRatio="none">
        {ticks.map((t) => (
          <line
            key={t}
            className={t ? 'chart-guide' : 'chart-base'}
            x1={0}
            y1={lineY(t)}
            x2={CHART_W}
            y2={lineY(t)}
          />
        ))}
        {children}
      </svg>
    </div>
  );
}

/** A dot that stays round although the SVG is stretched. */
export function Dot({ x, y, color, className }: { x: number; y: number; color: string; className?: string }) {
  return <line className={className ? `a-dot ${className}` : 'a-dot'} x1={x} y1={y} x2={x} y2={y} stroke={color} />;
}

interface ColumnsProps {
  /** Names the set of columns for screen readers. */
  label: string;
  count: number;
  /** The column whose figures are read out; it is also the chart's one tab stop. */
  active: number;
  onPick: (index: number) => void;
  name: (index: number) => string;
  description?: (index: number) => string | undefined;
  /** Marks inside a column, drawn over its hit area. */
  mark?: (index: number) => ReactNode;
  /** Left edge and width of a column; equal slots by default. */
  slot?: (index: number) => { x: number; width: number };
}

/** Columns across the plot: one tab stop, arrows move between them, a dragged finger scrubs. */
export function Columns({ label, count, active, onPick, name, description, mark, slot }: ColumnsProps) {
  const place = slot ?? ((i: number) => ({ x: (i * CHART_W) / count, width: CHART_W / count }));
  const onKeyDown = (index: number) => (e: KeyboardEvent<SVGGElement>) => {
    const to =
      e.key === 'ArrowLeft'
        ? index - 1
        : e.key === 'ArrowRight'
          ? index + 1
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? count - 1
              : e.key === 'Enter' || e.key === ' '
                ? index
                : null;
    if (to === null) return;
    e.preventDefault();
    const next = Math.min(count - 1, Math.max(0, to));
    onPick(next);
    (e.currentTarget.parentElement?.children[next] as SVGElement | undefined)?.focus();
  };
  // A touch stays captured by the column it started on, so the finger's position picks the column.
  const onPointerMove = (e: PointerEvent<SVGGElement>) => {
    if (e.pointerType === 'mouse') return;
    const svg = e.currentTarget.ownerSVGElement;
    const box = svg?.getBoundingClientRect();
    if (!box?.width) return;
    const x = ((e.clientX - box.left) / box.width) * CHART_W;
    let at = 0;
    while (at < count - 1 && x >= place(at).x + place(at).width) at++;
    onPick(at);
  };
  return (
    <g role="group" aria-label={label} onPointerMove={onPointerMove}>
      {Array.from({ length: count }, (_, i) => {
        const { x, width } = place(i);
        const pick = () => onPick(i);
        return (
          <g
            key={i}
            className={i === active ? 'a-col a-col-on' : 'a-col'}
            role="button"
            tabIndex={i === active ? 0 : -1}
            aria-label={name(i)}
            aria-description={description?.(i)}
            onPointerEnter={pick}
            onFocus={pick}
            onClick={pick}
            onKeyDown={onKeyDown(i)}
          >
            <rect className="a-hit" x={x} y={0} width={width} height={CHART_H} />
            {mark?.(i)}
          </g>
        );
      })}
    </g>
  );
}

/**
 * Which columns get a date under them: every one of a short run, else Mondays of a daily range or every
 * week of a weekly one, thinned to at most `max`.
 */
export function axisTicks(from: string[], unit: 'day' | 'week', max: number): number[] {
  const all = from.map((_, i) => i);
  const candidates = unit === 'day' && from.length > 14 ? all.filter((i) => weekdayOf(from[i]) === 'mon') : all;
  const step = Math.max(1, Math.ceil(candidates.length / max));
  return candidates.filter((_, i) => i % step === 0);
}

/** Labels under a chart, each centred on its place (0 to 1) along the plot. */
export function XAxis({ labels }: { labels: { at: number; text: string }[] }) {
  return (
    <div className="a-xaxis" aria-hidden="true">
      {labels.map((l) => (
        <span key={l.at} style={{ left: `${l.at * 100}%` }}>
          {l.text}
        </span>
      ))}
    </div>
  );
}
