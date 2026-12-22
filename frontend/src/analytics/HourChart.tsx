import { useState } from 'react';
import { LinePath } from '@visx/shape';
import { CHART_H, CHART_W, column, Plot, yAxis } from './chart';
import { formatCount } from './format';
import type { Hourly } from './metrics';

const SERIES = [
  { key: 'weekday', label: 'Weekdays', color: '#0f7a5a' },
  { key: 'off', label: 'Weekends & holidays', color: '#7a4fb5' },
] as const;

const WIDTH = CHART_W / 24;
const HOURS = Array.from({ length: 24 }, (_, h) => h);

export function HourChart({ weekday, off }: { weekday: Hourly | null; off: Hourly | null }) {
  const [active, setActive] = useState(8);
  const shown = SERIES.flatMap((s) => {
    const values = s.key === 'weekday' ? weekday : off;
    return values ? [{ ...s, values }] : [];
  });
  const { y, ticks } = yAxis(Math.max(0, ...shown.flatMap((s) => s.values.map((v) => v ?? 0))));
  const label = (hour: number) =>
    `${hour}:00: ${shown
      .map((s) => {
        const value = s.values[hour];
        return `${s.label.toLowerCase()} ${value === null ? 'no data' : formatCount(value)}`;
      })
      .join(', ')}`;
  return (
    <>
      <ul className="a-legend">
        {shown.map((s) => (
          <li key={s.key}>
            <span className="a-swatch" style={{ background: s.color }} />
            {s.label}
          </li>
        ))}
      </ul>
      <p className="a-readout">{label(active)}</p>
      <Plot ticks={ticks}>
        {HOURS.map((hour) => (
          <g key={hour} {...column(label(hour), () => setActive(hour))}>
            <rect className="a-hit" x={hour * WIDTH} y={0} width={WIDTH} height={CHART_H} />
          </g>
        ))}
        {shown.map((s) => (
          <LinePath
            key={s.key}
            data-testid="hour-line"
            className="a-line"
            data={s.values.map((value, hour) => ({ value, hour }))}
            x={(d) => (d.hour + 0.5) * WIDTH}
            y={(d) => y(d.value ?? 0)}
            defined={(d) => d.value !== null}
            stroke={s.color}
          />
        ))}
      </Plot>
      <div className="a-xaxis a-xaxis-hours" aria-hidden="true">
        {[0, 6, 12, 18].map((h) => (
          <span key={h}>{h}:00</span>
        ))}
      </div>
    </>
  );
}
