import { useId, useMemo, useState } from 'react';
import type { Station } from '../data/types';
import type { AnalyticsDay } from './data';
import { formatNet, GAIN, LOSS } from './format';
import { netByStation, WINDOWS, type NetWindow, type Ranked } from './metrics';
import { NetMap, type NetItem } from './NetMap';
import { stationName } from './Rankings';
import { Section } from './Section';

const NET_LISTED = 5;
/** Smallest change that doesn't print as 0.0. */
const PRINTABLE = 0.05;
const LABELS: Record<NetWindow, string> = { morning: 'Morning', afternoon: 'Afternoon' };

interface Props {
  token: string;
  days: AnalyticsDay[];
  stations: Map<string, Station>;
}

interface NetListProps {
  title: string;
  /** The circle colour of this direction on the map. */
  color: string;
  items: Ranked[];
  stations: Map<string, Station>;
}

function NetList({ title, color, items, stations }: NetListProps) {
  const id = useId();
  return (
    <div>
      <h3 id={id}>
        <span className="a-swatch a-swatch-round" style={{ background: color }} />
        {title}
      </h3>
      <ol aria-labelledby={id}>
        {items.map((r) => (
          <li key={r.id}>
            <span>{stationName(stations, r.id)}</span>
            <b>{formatNet(r.value)}</b>
          </li>
        ))}
      </ol>
      {items.length === 0 && <p className="muted">None.</p>}
    </div>
  );
}

export function NetFlow({ token, days, stations }: Props) {
  const [window, setWindow] = useState<NetWindow>('morning');
  const net = useMemo(() => netByStation(days, window), [days, window]);
  const items = useMemo(
    () =>
      net.flatMap((r): NetItem[] => {
        const station = stations.get(r.id);
        return station ? [{ station, net: r.value }] : [];
      }),
    [net, stations],
  );
  const gains = net.filter((r) => r.value >= PRINTABLE).slice(0, NET_LISTED);
  const losses = net.filter((r) => r.value <= -PRINTABLE).reverse().slice(0, NET_LISTED);
  const [start, end] = WINDOWS[window];
  return (
    <Section title="Where bikes go">
      <div className="a-net-head">
        <div className="segmented" role="group" aria-label="Time of day">
          {(['morning', 'afternoon'] as const).map((w) => (
            <button key={w} type="button" aria-pressed={w === window} onClick={() => setWindow(w)}>
              {LABELS[w]}
            </button>
          ))}
        </div>
        <span className="muted">
          {start}:00 to {end}:00, bikes per day
        </span>
      </div>
      <NetMap token={token} items={items} />
      <p className="a-foot">
        Returns minus pickups. The data has no trips, so this shows where bikes gather, not the routes they took.
      </p>
      <div className="a-ranks">
        <NetList title="Gaining bikes" color={GAIN} items={gains} stations={stations} />
        <NetList title="Losing bikes" color={LOSS} items={losses} stations={stations} />
      </div>
    </Section>
  );
}
