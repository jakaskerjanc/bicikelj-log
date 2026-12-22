import { useState } from 'react';
import { CHART_H, CHART_W, XAxis } from './chart';
import { formatCount, formatDay } from './format';
import { Scatter } from './Scatter';
import { DRY_MM, type ComparedDay } from './weather';

const MM_TICKS = [2, 5, 10, 20, 30, 50, 75, 100];
/** The dry days, most of them, have their own stretch at the start; rain's scale begins past it. */
const DRY_END = 0.28 * CHART_W;
const WET_START = 0.31 * CHART_W;
const INSET = 0.015 * CHART_W;

/** Rides for every ten of a dry day at that time of year, against daytime rain. */
export function RainChart({ days }: { days: ComparedDay[] }) {
  const [picked, setPicked] = useState<string | null>(null);
  const sorted = [...days].sort((a, b) => a.rain - b.rain || a.date.localeCompare(b.date));
  // The keyboard starts on the wettest day.
  const found = sorted.findIndex((d) => d.date === picked);
  const active = found < 0 ? sorted.length - 1 : found;

  // A square-root scale, so the many light days are not on top of each other.
  const max = Math.max(10, Math.ceil(sorted[sorted.length - 1].rain / 10) * 10);
  const root = Math.sqrt(DRY_MM);
  const scale = (mm: number) => WET_START + ((Math.sqrt(mm) - root) / (Math.sqrt(max) - root)) * (CHART_W - WET_START);
  const dry = sorted.filter((d) => d.rain < DRY_MM).length;
  // Across the dry stretch the place means nothing; it only keeps the dots apart.
  const x = sorted.map((d, i) =>
    d.rain < DRY_MM ? INSET + ((i + 0.5) / dry) * (DRY_END - 2 * INSET) : scale(d.rain),
  );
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
  const split = (DRY_END + WET_START) / 2;

  return (
    <div className="a-scatter">
      <p className="a-axis-title">Rides for every 10 usual, one dot per weekday</p>
      <Scatter
        label="Weekdays by rain"
        points={points}
        active={sorted[active].date}
        onPick={setPicked}
        ticks={[10, 5, 0]}
        top={top}
      >
        <line className="a-split" x1={split} y1={0} x2={split} y2={CHART_H} />
      </Scatter>
      <XAxis
        labels={[
          { at: DRY_END / 2 / CHART_W, text: 'Dry' },
          ...MM_TICKS.filter((mm) => mm <= max).map((mm) => ({ at: scale(mm) / CHART_W, text: String(mm) })),
        ]}
      />
      <p className="a-axis-title a-axis-x">Daytime rain, mm</p>
    </div>
  );
}
