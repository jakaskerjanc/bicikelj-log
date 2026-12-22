import { useState } from 'react';
import { LinePath } from '@visx/shape';
import { CHART_W, Columns, Dot, Plot, XAxis, yAxis } from './chart';
import { formatCount, formatDay } from './format';
import type { TemperatureTrend } from './weather';

const COLOR = '#0f7a5a';
const STEP = 5;

const degrees = (t: number) => `${Math.round(t)}`.replace('-', '−');

/** Daytime pickups of each dry weekday against its temperature. */
export function TemperatureChart({ days, line }: Pick<TemperatureTrend, 'days' | 'line'>) {
  const [picked, setPicked] = useState<string | null>(null);
  // The newest day until another is picked.
  const newest = days.reduce((at, d, i) => (d.date > days[at].date ? i : at), 0);
  const found = days.findIndex((d) => d.date === picked);
  const active = found < 0 ? newest : found;

  const low = Math.floor(days[0].temp / STEP) * STEP;
  const high = Math.max(low + STEP, Math.ceil(days[days.length - 1].temp / STEP) * STEP);
  const x = (temp: number) => ((temp - low) / (high - low)) * CHART_W;
  const { y, ticks } = yAxis(Math.max(...days.map((d) => d.pickups)));
  // Each day answers from halfway to its colder neighbour to halfway to its warmer one.
  const edge = (i: number) => (i <= 0 ? 0 : i >= days.length ? CHART_W : (x(days[i - 1].temp) + x(days[i].temp)) / 2);
  const figures = (i: number) => `${degrees(days[i].temp)} °C, ${formatCount(days[i].pickups)} pickups`;
  const name = (i: number) => `${formatDay(days[i].date)}: ${figures(i)}`;
  const degreeTicks = Array.from({ length: (high - low) / STEP + 1 }, (_, i) => low + i * STEP);

  return (
    <div className="a-scatter">
      <p className="a-readout">{name(active)}</p>
      <Plot ticks={ticks}>
        <Columns
          label="Dry weekdays by temperature"
          count={days.length}
          active={active}
          onPick={(i) => setPicked(days[i].date)}
          name={name}
          slot={(i) => ({ x: edge(i), width: edge(i + 1) - edge(i) })}
        />
        {days.map((d) => (
          <g key={d.date} className="a-day">
            <Dot x={x(d.temp)} y={y(d.pickups)} color={COLOR} />
          </g>
        ))}
        <LinePath
          className="a-line a-trend"
          data={line}
          x={(d) => x(d.temp)}
          y={(d) => y(d.pickups)}
          stroke="currentColor"
        />
        <Dot x={x(days[active].temp)} y={y(days[active].pickups)} color="#1b2e35" />
      </Plot>
      {/* No label at the far end: it would hang over the edge of a phone. */}
      <XAxis labels={degreeTicks.slice(0, -1).map((t) => ({ at: (t - low) / (high - low), text: `${degrees(t)} °C` }))} />
    </div>
  );
}
