import { useState } from 'react';
import { scaleBand } from '@visx/scale';
import { Bar, LinePath } from '@visx/shape';
import { CHART_H, CHART_W, column, Plot, yAxis } from './chart';
import { formatCount, formatDay, formatShortDate } from './format';
import type { TrendBar } from './metrics';

interface Props {
  unit: 'day' | 'week';
  bars: TrendBar[];
  /** Dates that were recorded, whether or not the day filter counts them. */
  recorded: ReadonlySet<string>;
  /** One entry per bar; null while the weather is loading or unavailable. */
  weather: { rain: number | null; temp: number | null }[] | null;
}

const STRIP_H = 40;

function weatherText({ rain, temp }: { rain: number | null; temp: number | null }): string {
  if (rain === null && temp === null) return 'weather unknown';
  const wet = rain === null ? 'rain unknown' : `${rain.toFixed(1)} mm rain`;
  return `${wet}, ${temp === null ? 'temperature unknown' : `${Math.round(temp)} °C`}`;
}

export function TrendChart({ unit, bars, recorded, weather }: Props) {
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
  const index = active !== null && active < bars.length ? active : bars.length - 1;
  const rainTop = Math.max(1, ...(weather ?? []).map((w) => w.rain ?? 0));
  const temps = (weather ?? []).flatMap((w) => w.temp ?? []);
  const [low, high] = temps.length ? [Math.min(...temps), Math.max(...temps)] : [0, 0];
  // Temperature has its own small scale; a flat run is drawn along the middle.
  const tempY = (t: number) => (high === low ? STRIP_H / 2 : 3 + ((high - t) / (high - low)) * (STRIP_H - 6));
  return (
    <>
      <p className="a-readout">
        {label(bars[index])}
        {weather && <span className="a-readout-weather">{weatherText(weather[index])}</span>}
      </p>
      <Plot ticks={ticks}>
        {bars.map((bar, i) => {
          const left = x(i) ?? 0;
          const height = bar.pickups === null ? 0 : CHART_H - y(bar.pickups);
          return (
            <g key={bar.from} {...column(label(bar), () => setActive(i))} aria-description={weather ? weatherText(weather[i]) : undefined}>
              <rect className="a-hit" x={left} y={0} width={x.bandwidth()} height={CHART_H} />
              <Bar className={bar.partial ? 'a-bar a-bar-partial' : 'a-bar'} x={left} y={CHART_H - height} width={x.bandwidth()} height={height} />
            </g>
          );
        })}
      </Plot>
      {weather && (
        <>
          <p className="a-strip-title">Rain, mm (up to {rainTop.toFixed(1)})</p>
          <svg className="a-strip" viewBox={`0 0 ${CHART_W} ${STRIP_H}`} preserveAspectRatio="none" aria-hidden="true">
            <line className="chart-base" x1={0} y1={STRIP_H - 0.5} x2={CHART_W} y2={STRIP_H - 0.5} />
            {weather.map((w, i) => {
              const h = ((w.rain ?? 0) / rainTop) * STRIP_H;
              return <rect key={bars[i].from} fill="#2563a8" x={x(i)} y={STRIP_H - h} width={x.bandwidth()} height={h} />;
            })}
          </svg>
          <p className="a-strip-title">
            Temperature, °C{temps.length > 0 && ` (${Math.round(low)} to ${Math.round(high)})`}
          </p>
          <svg className="a-strip" viewBox={`0 0 ${CHART_W} ${STRIP_H}`} preserveAspectRatio="none" aria-hidden="true">
            <LinePath
              className="a-line"
              stroke="#4e6167"
              data={weather.map((w, i) => ({ temp: w.temp, i }))}
              x={(d) => (x(d.i) ?? 0) + x.bandwidth() / 2}
              y={(d) => tempY(d.temp ?? 0)}
              defined={(d) => d.temp !== null}
            />
          </svg>
        </>
      )}
      <div className="a-xaxis" aria-hidden="true">
        <span>{formatShortDate(bars[0].from)}</span>
        <span>{formatShortDate(bars[bars.length - 1].to)}</span>
      </div>
    </>
  );
}
