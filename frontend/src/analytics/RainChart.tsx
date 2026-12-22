import { useState } from 'react';
import { CHART_H, CHART_W, Columns, Dot, Plot, XAxis } from './chart';
import { formatCount, formatDay } from './format';
import { DRY_MM, type ComparedDay } from './weather';

const COLOR = '#0f7a5a';
const MM_TICKS = [0, 2, 5, 10, 20, 30, 50, 75, 100];
/** The dry days share the start of the axis, up to where drizzle begins. */
const DRY_SPREAD = 0.85;

/** Rides for every ten of a dry day at that time of year, against daytime rain. */
export function RainChart({ days }: { days: ComparedDay[] }) {
  const [picked, setPicked] = useState<string | null>(null);
  const sorted = [...days].sort((a, b) => a.rain - b.rain || a.date.localeCompare(b.date));
  // The wettest day until another is picked.
  const found = sorted.findIndex((d) => d.date === picked);
  const active = found < 0 ? sorted.length - 1 : found;

  // A square-root scale, so the many dry and light days are not on top of each other.
  const max = Math.max(10, Math.ceil(sorted[sorted.length - 1].rain / 10) * 10);
  const scale = (mm: number) => Math.sqrt(mm / max) * CHART_W;
  const dry = sorted.filter((d) => d.rain < DRY_MM).length;
  const x = sorted.map((d, i) => (d.rain < DRY_MM ? ((i + 0.5) / dry) * scale(DRY_MM) * DRY_SPREAD : scale(d.rain)));
  const rides = sorted.map((d) => 10 * (1 + d.change));
  const top = Math.max(14, Math.ceil(Math.max(...rides)));
  const y = (value: number) => CHART_H * (1 - value / top);
  // Each day answers from halfway to the day before it to halfway to the next.
  const edge = (i: number) => (i <= 0 ? 0 : i >= sorted.length ? CHART_W : (x[i - 1] + x[i]) / 2);
  const name = (i: number) => {
    const d = sorted[i];
    return `${formatDay(d.date)}: ${d.rain.toFixed(1)} mm, ${formatCount(d.pickups)} pickups. A dry day then had ${formatCount(d.usual)}.`;
  };

  return (
    <div className="a-scatter">
      <p className="a-sub">Rides for every 10 on a dry day at that time of year, one dot per weekday.</p>
      <p className="a-readout">{name(active)}</p>
      <Plot ticks={[10, 5, 0]} top={top}>
        <Columns
          label="Weekdays by rain"
          count={sorted.length}
          active={active}
          onPick={(i) => setPicked(sorted[i].date)}
          name={name}
          slot={(i) => ({ x: edge(i), width: edge(i + 1) - edge(i) })}
        />
        {sorted.map((d, i) => (
          <g key={d.date} className="a-day">
            <Dot x={x[i]} y={y(rides[i])} color={COLOR} />
          </g>
        ))}
        <Dot x={x[active]} y={y(rides[active])} color="#1b2e35" />
      </Plot>
      <XAxis
        labels={MM_TICKS.filter((mm) => mm < max).map((mm) => ({ at: scale(mm) / CHART_W, text: `${mm} mm` }))}
      />
    </div>
  );
}
