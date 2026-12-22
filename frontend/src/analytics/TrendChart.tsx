import { useState } from 'react';
import { scaleBand } from '@visx/scale';
import { Bar } from '@visx/shape';
import { CHART_H, CHART_W, column, Plot, yAxis } from './chart';
import { formatCount, formatDay, formatShortDate } from './format';
import type { TrendBar } from './metrics';

interface Props {
  unit: 'day' | 'week';
  bars: TrendBar[];
  /** Dates that were recorded, whether or not the day filter counts them. */
  recorded: ReadonlySet<string>;
}

export function TrendChart({ unit, bars, recorded }: Props) {
  const [active, setActive] = useState<number | null>(null);
  const x = scaleBand({ domain: bars.map((_, i) => i), range: [0, CHART_W], padding: 0.14 });
  const { y, ticks } = yAxis(Math.max(0, ...bars.map((b) => b.pickups ?? 0)));
  const label = (bar: TrendBar) => {
    const when = unit === 'day' ? formatDay(bar.from) : `Week of ${formatShortDate(bar.from)}`;
    if (bar.pickups === null) {
      return `${when}: ${unit === 'day' && recorded.has(bar.from) ? 'not in this filter' : 'no data'}`;
    }
    const figure = `${formatCount(bar.pickups)} pickups${unit === 'week' ? ' a day' : ''}`;
    return `${when}: ${figure}${bar.partial ? ', partial data' : ''}`;
  };
  // The newest bar until another is picked; a range change can leave the picked index out of bounds.
  const shown = bars[active ?? -1] ?? bars[bars.length - 1];
  return (
    <>
      <p className="a-readout">{label(shown)}</p>
      <Plot ticks={ticks}>
        {bars.map((bar, i) => {
          const left = x(i) ?? 0;
          const height = bar.pickups === null ? 0 : CHART_H - y(bar.pickups);
          return (
            <g key={bar.from} {...column(label(bar), () => setActive(i))}>
              <rect className="a-hit" x={left} y={0} width={x.bandwidth()} height={CHART_H} />
              <Bar className={bar.partial ? 'a-bar a-bar-partial' : 'a-bar'} x={left} y={CHART_H - height} width={x.bandwidth()} height={height} />
            </g>
          );
        })}
      </Plot>
      <div className="a-xaxis" aria-hidden="true">
        <span>{formatShortDate(bars[0].from)}</span>
        <span>{formatShortDate(bars[bars.length - 1].to)}</span>
      </div>
    </>
  );
}
