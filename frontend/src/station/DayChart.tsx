import type { KeyboardEvent } from 'react';
import { scaleBand, scaleLinear } from '@visx/scale';
import { Bar } from '@visx/shape';
import { TimeTicks } from '../controls/TimeTicks';
import { colorFor } from '../data/colors';
import { groupMeans, slotLabel } from '../data/slots';
import { formatPercent } from '../data/stations';
import { SLOTS_PER_DAY, type Mode, type Series } from '../data/types';

interface Props {
  counts: Series; // 96 slots of typical bikes / free docks: the bar height
  chances: Series; // 96 slots of chance empty / full: the bar colour
  capacity: number;
  mode: Mode;
  slot: number;
  compact: boolean; // phones: 48 half-hour bars instead of 96
  onSelect: (slot: number) => void;
  /** How 96 values become one per bar; the mean by default. */
  group?: (values: Series, size: number) => Series;
  /** A bar's accessible name; by default the typical count and chance. */
  label?: (slot: number, count: number | null, chance: number | null) => string;
}

// Internal coordinates; the SVG stretches to the container width, so nothing is measured.
const W = 960;
const H = 68;
// Share of the height for an empty slot and for no data, so those bars stay visible and clickable.
const MIN_SHARE = 0.03;
const NO_DATA_SHARE = 0.06;

function barLabel(slot: number, count: number | null, chance: number | null, mode: Mode): string {
  if (count === null || chance === null) return `${slotLabel(slot)}: no data`;
  const [what, risk] = mode === 'bikes' ? ['bikes', 'empty'] : ['free docks', 'full'];
  return `${slotLabel(slot)}: ${Math.round(count)} ${what}, ${formatPercent(chance)} chance ${risk}`;
}

export function DayChart(props: Props) {
  const { counts, chances, capacity, mode, slot, compact, onSelect, group = groupMeans } = props;
  const label = props.label ?? ((s: number, count: number | null, chance: number | null) => barLabel(s, count, chance, mode));
  const slotsPerBar = compact ? 2 : 1;
  const heights = group(counts, slotsPerBar);
  const colors = group(chances, slotsPerBar);
  const selected = Math.floor(slot / slotsPerBar);
  const x = scaleBand({ domain: heights.map((_, i) => i), range: [0, W], paddingInner: 0.28 });
  const y = scaleLinear({ domain: [0, 1], range: [0, H], clamp: true });
  return (
    <div className="day-chart">
      <svg className="bars" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        <line className="chart-guide" x1={0} y1={0.5} x2={W} y2={0.5} />
        <line className="chart-guide" x1={0} y1={H / 2} x2={W} y2={H / 2} />
        <line className="chart-base" x1={0} y1={H - 0.5} x2={W} y2={H - 0.5} />
        {heights.map((count, i) => {
          const select = () => onSelect(i * slotsPerBar);
          // <g role="button"> doesn't get a native button's Enter/Space activation.
          const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              select();
            }
          };
          const h = count === null ? y(NO_DATA_SHARE) : y(Math.max(capacity > 0 ? count / capacity : 0, MIN_SHARE));
          const left = x(i) ?? 0;
          const bw = x.bandwidth();
          const isCurrent = i === selected;
          return (
            <g
              key={i}
              className="bar-hit"
              role="button"
              tabIndex={0}
              aria-label={label(i * slotsPerBar, count, colors[i])}
              aria-current={isCurrent ? 'true' : undefined}
              onClick={select}
              onKeyDown={onKeyDown}
            >
              {/* full-height hit area; tinted to mark the selected and focused column */}
              <rect className="bar-slot" x={left} y={0} width={bw} height={H} />
              {isCurrent && (
                <line className="bar-marker" x1={left + bw / 2} y1={0} x2={left + bw / 2} y2={H} />
              )}
              <Bar className="bar" x={left} y={H - h} width={bw} height={h} fill={colorFor(colors[i])} rx={1.5} />
            </g>
          );
        })}
      </svg>
      <TimeTicks span={SLOTS_PER_DAY} />
    </div>
  );
}
