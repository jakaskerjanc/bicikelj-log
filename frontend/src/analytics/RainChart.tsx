import { useState } from 'react';
import { CHART_H, CHART_W, XAxis } from './chart';
import { formatCount, formatDay } from './format';
import { Scatter } from './Scatter';
import { DRY_MM, type ComparedDay } from './weather';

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
  const points = sorted.map((d, i) => {
    const mm = `${d.rain.toFixed(1)} mm`;
    const pickups = `${formatCount(d.pickups)} pickups`;
    const usual = `A dry day then had ${formatCount(d.usual)}`;
    return {
      id: d.date,
      x: x[i],
      y: y(rides[i]),
      name: `${formatDay(d.date)}: ${mm}, ${pickups}. ${usual}.`,
      tip: [formatDay(d.date), `${mm} · ${pickups}`, usual],
    };
  });

  return (
    <div className="a-scatter">
      <p className="a-sub">Rides for every 10 on a dry day at that time of year, one dot per weekday.</p>
      <p className="a-readout">{points[active].name}</p>
      <Scatter
        label="Weekdays by rain"
        points={points}
        active={sorted[active].date}
        onPick={setPicked}
        ticks={[10, 5, 0]}
        top={top}
      />
      <XAxis
        labels={MM_TICKS.filter((mm) => mm < max).map((mm) => ({ at: scale(mm) / CHART_W, text: `${mm} mm` }))}
      />
    </div>
  );
}
