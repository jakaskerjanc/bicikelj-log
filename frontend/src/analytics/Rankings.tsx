import { formatPercent, titleCase } from '../data/stations';
import type { Station } from '../data/types';
import { formatCount } from './format';
import type { Ranked } from './metrics';

export const stationName = (stations: Map<string, Station>, id: string) => {
  const station = stations.get(id);
  return station ? titleCase(station.name) : `Station ${id}`;
};

interface Props {
  rankings: { busiest: Ranked[]; empty: Ranked[]; full: Ranked[] };
  stations: Map<string, Station>;
}

const LISTS = [
  { key: 'busiest', title: 'Busiest', format: (v: number) => `${formatCount(v)} a day` },
  { key: 'empty', title: 'Most often empty', format: formatPercent },
  { key: 'full', title: 'Most often full', format: formatPercent },
] as const;

export function Rankings({ rankings, stations }: Props) {
  return (
    <div className="a-ranks">
      {LISTS.map((list) => (
        <div key={list.key}>
          <h3>{list.title}</h3>
          <ol>
            {rankings[list.key].map((r) => (
              <li key={r.id}>
                <span>{stationName(stations, r.id)}</span>
                <b>{list.format(r.value)}</b>
              </li>
            ))}
          </ol>
          {rankings[list.key].length === 0 && <p className="muted">None.</p>}
        </div>
      ))}
      <p className="a-foot">Busiest counts pickups plus returns.</p>
    </div>
  );
}
