import { useState } from 'react';
import { LinePath } from '@visx/shape';
import { CHART_W, XAxis, yAxis } from './chart';
import { formatCount, formatDay } from './format';
import { Scatter } from './Scatter';
import type { TemperatureTrend } from './weather';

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
  const points = days.map((d) => {
    const pickups = `${formatCount(d.pickups)} pickups`;
    const figures = `${degrees(d.temp)} °C`;
    return {
      id: d.date,
      x: x(d.temp),
      y: y(d.pickups),
      name: `${formatDay(d.date)}: ${figures}, ${pickups}`,
      tip: [formatDay(d.date), `${figures} · ${pickups}`],
    };
  });
  const degreeTicks = Array.from({ length: (high - low) / STEP + 1 }, (_, i) => low + i * STEP);

  return (
    <div className="a-scatter">
      <p className="a-readout">{points[active].name}</p>
      <Scatter label="Dry weekdays by temperature" points={points} active={days[active].date} onPick={setPicked} ticks={ticks}>
        <LinePath
          className="a-line a-trend"
          data={line}
          x={(d) => x(d.temp)}
          y={(d) => y(d.pickups)}
          stroke="currentColor"
        />
      </Scatter>
      {/* No label at the far end: it would hang over the edge of a phone. */}
      <XAxis labels={degreeTicks.slice(0, -1).map((t) => ({ at: (t - low) / (high - low), text: `${degrees(t)} °C` }))} />
    </div>
  );
}
