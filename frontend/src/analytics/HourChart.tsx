import { useState } from 'react';
import { LinePath } from '@visx/shape';
import { useIsDesktop } from '../useIsDesktop';
import { CHART_H, CHART_W, Columns, Dot, Plot, XAxis, yAxis } from './chart';
import { ChartTip, overDrawing } from './ChartTip';
import { formatCount } from './format';
import type { Hourly } from './metrics';

const SERIES = [
  { key: 'weekday', label: 'Weekdays', color: '#0f7a5a' },
  { key: 'off', label: 'Weekends & holidays', color: '#7a4fb5' },
] as const;

const WIDTH = CHART_W / 24;
const AXIS_HOURS = [0, 3, 6, 9, 12, 15, 18, 21];

export function HourChart({ weekday, off }: { weekday: Hourly | null; off: Hourly | null }) {
  const [active, setActive] = useState(8);
  const desktop = useIsDesktop();
  const shown = SERIES.flatMap((s) => {
    const values = s.key === 'weekday' ? weekday : off;
    return values ? [{ ...s, values }] : [];
  });
  const { y, ticks } = yAxis(Math.max(0, ...shown.flatMap((s) => s.values.map((v) => v ?? 0))));
  const figure = (value: number | null) => (value === null ? 'no data' : formatCount(value));
  const label = (hour: number) =>
    `${hour}:00: ${shown.map((s) => `${s.label.toLowerCase()} ${figure(s.values[hour])}`).join(', ')}`;
  return (
    <>
      {/* The readout is the legend too: each line's name stands beside its figure. */}
      <div className="a-readout a-hours">
        <span>{active}:00</span>
        <ul className="a-legend">
          {shown.map((s) => (
            <li key={s.key}>
              <span className="a-swatch" style={{ background: s.color }} />
              {s.label} <b>{figure(s.values[active])}</b>
            </li>
          ))}
        </ul>
      </div>
      <ChartTip
        x={(active + 0.5) / 24}
        // above the higher line
        y={y(Math.max(0, ...shown.map((s) => s.values[active] ?? 0))) / CHART_H}
        lines={[`${active}:00`, ...shown.map((s) => `${s.label} ${figure(s.values[active])}`)]}
        onPoint={overDrawing}
      >
      <Plot ticks={ticks}>
        <Columns label="Hourly figures" count={24} active={active} onPick={setActive} name={label} />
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
        {shown.map((s) => {
          const value = s.values[active];
          return value === null ? null : <Dot key={s.key} x={(active + 0.5) * WIDTH} y={y(value)} color={s.color} />;
        })}
      </Plot>
      </ChartTip>
      <XAxis labels={AXIS_HOURS.map((h) => ({ at: (h + 0.5) / 24, text: desktop ? `${h}:00` : String(h) }))} />
    </>
  );
}
