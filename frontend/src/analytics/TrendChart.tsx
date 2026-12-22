import { useState } from 'react';
import { LinePath } from '@visx/shape';
import { useIsDesktop } from '../useIsDesktop';
import { axisTicks, CHART_H, CHART_W, Columns, Dot, Plot, XAxis, yAxis } from './chart';
import { ChartTip, overDrawing } from './ChartTip';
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
/** Share of a bar's slot that the bar fills. */
const BAR = 0.82;

const degrees = (t: number) => `${Math.round(t)}`.replace('-', '−');

function weatherText({ rain, temp }: { rain: number | null; temp: number | null }): string {
  if (rain === null && temp === null) return 'weather unknown';
  const wet = rain === null ? 'rain unknown' : `${rain.toFixed(1)} mm rain`;
  return `${wet}, ${temp === null ? 'temperature unknown' : `${degrees(temp)} °C`}`;
}

export function TrendChart({ unit, bars, recorded, weather }: Props) {
  // Picked by date, so it stays on the same day when the range around it changes.
  const [picked, setPicked] = useState<string | null>(null);
  const desktop = useIsDesktop();
  const step = CHART_W / bars.length;
  const width = step * BAR;
  const left = (i: number) => i * step + (step - width) / 2;
  const centre = (i: number) => (i + 0.5) * step;
  const { y, ticks } = yAxis(Math.max(0, ...bars.map((b) => b.pickups ?? 0)));
  const when = (bar: TrendBar) => (unit === 'day' ? formatDay(bar.from) : `Week of ${formatShortDate(bar.from)}`);
  const figure = (bar: TrendBar) => {
    if (bar.pickups === null) return unit === 'day' && recorded.has(bar.from) ? 'not in this filter' : 'no data';
    const pickups = `${formatCount(bar.pickups)} pickups${unit === 'week' ? ' a day' : ''}`;
    return `${pickups}${bar.partial ? ', partial data' : ''}`;
  };
  const label = (bar: TrendBar) => `${when(bar)}: ${figure(bar)}`;
  // Until a bar is picked: the newest one that has both figures and weather, as weather runs a day or two late.
  const newest = (ok: (bar: TrendBar, i: number) => boolean) => {
    for (let i = bars.length - 1; i >= 0; i--) if (ok(bars[i], i)) return i;
    return -1;
  };
  const known = (i: number) => !!weather && (weather[i].rain !== null || weather[i].temp !== null);
  const chosen = bars.findIndex((b) => b.from === picked);
  const index =
    [
      chosen,
      newest((b, i) => b.pickups !== null && !b.partial && known(i)),
      newest((b) => b.pickups !== null),
    ].find((i) => i >= 0) ?? bars.length - 1;
  const rainTop = Math.max(1, ...(weather ?? []).map((w) => w.rain ?? 0));
  const temps = (weather ?? []).flatMap((w) => w.temp ?? []);
  const [low, high] = temps.length ? [Math.min(...temps), Math.max(...temps)] : [0, 0];
  // Temperature has its own small scale; a flat run is drawn along the middle.
  const tempY = (t: number) => (high === low ? STRIP_H / 2 : 3 + ((high - t) / (high - low)) * (STRIP_H - 6));
  const pickedTemp = weather?.[index].temp ?? null;
  const at = (index + 0.5) / bars.length;
  // The strips have no columns of their own, so the pointer's place along them picks the day.
  const pickAt = (x: number, _y: number, width: number) => {
    if (x < 0 || x > width) return false;
    setPicked(bars[Math.min(bars.length - 1, Math.floor((x / width) * bars.length))].from);
    return true;
  };
  const rain = weather?.[index].rain ?? null;
  const band = <rect className="a-band" x={index * step} y={0} width={step} height={STRIP_H} />;
  return (
    <>
      <p className="a-readout">
        {label(bars[index])}
        {weather && <span className="a-readout-weather">{weatherText(weather[index])}</span>}
      </p>
      <ChartTip
        x={at}
        y={y(bars[index].pickups ?? 0) / CHART_H}
        lines={[when(bars[index]), figure(bars[index]), ...(weather ? [weatherText(weather[index])] : [])]}
        onPoint={overDrawing}
      >
      <Plot ticks={ticks}>
        <Columns
          label={unit === 'day' ? 'Daily figures' : 'Weekly figures'}
          count={bars.length}
          active={index}
          onPick={(i) => setPicked(bars[i].from)}
          name={(i) => label(bars[i])}
          description={(i) => (weather ? weatherText(weather[i]) : undefined)}
          mark={(i) => {
            const { pickups, partial } = bars[i];
            const height = pickups === null ? 0 : CHART_H - y(pickups);
            return (
              <rect
                className={partial ? 'a-bar a-bar-partial' : 'a-bar'}
                x={left(i)}
                y={CHART_H - height}
                width={width}
                height={height}
              />
            );
          }}
        />
      </Plot>
      </ChartTip>
      {weather && (
        <>
          <p className="a-strip-title">Rain, mm (up to {rainTop.toFixed(1)})</p>
          <ChartTip
            className="a-strip-tip"
            x={at}
            y={0}
            lines={[when(bars[index]), rain === null ? 'rain unknown' : `${rain.toFixed(1)} mm rain`]}
            onPoint={pickAt}
          >
          <svg className="a-strip" viewBox={`0 0 ${CHART_W} ${STRIP_H}`} preserveAspectRatio="none" aria-hidden="true">
            {band}
            <line className="chart-base" x1={0} y1={STRIP_H - 0.5} x2={CHART_W} y2={STRIP_H - 0.5} />
            {weather.map((w, i) => {
              const h = ((w.rain ?? 0) / rainTop) * STRIP_H;
              return <rect key={bars[i].from} fill="#2563a8" x={left(i)} y={STRIP_H - h} width={width} height={h} />;
            })}
          </svg>
          </ChartTip>
          <p className="a-strip-title">
            Temperature, °C{temps.length > 0 && ` (${degrees(low)} to ${degrees(high)})`}
          </p>
          <ChartTip
            className="a-strip-tip"
            x={at}
            y={0}
            lines={[when(bars[index]), pickedTemp === null ? 'temperature unknown' : `${degrees(pickedTemp)} °C`]}
            onPoint={pickAt}
          >
          <svg className="a-strip" viewBox={`0 0 ${CHART_W} ${STRIP_H}`} preserveAspectRatio="none" aria-hidden="true">
            {band}
            <LinePath
              className="a-line"
              stroke="#4e6167"
              data={weather.map((w, i) => ({ temp: w.temp, i }))}
              x={(d) => centre(d.i)}
              y={(d) => tempY(d.temp ?? 0)}
              defined={(d) => d.temp !== null}
            />
            {pickedTemp !== null && <Dot x={centre(index)} y={tempY(pickedTemp)} color="#4e6167" />}
          </svg>
          </ChartTip>
        </>
      )}
      <XAxis
        labels={axisTicks(
          bars.map((b) => b.from),
          unit,
          desktop ? 8 : 4,
        ).map((i) => ({ at: (i + 0.5) / bars.length, text: formatShortDate(bars[i].from) }))}
      />
    </>
  );
}
