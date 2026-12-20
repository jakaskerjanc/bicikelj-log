import { colorFor } from '../data/colors';
import { liveCount, type LiveStation } from '../data/live';
import { counts, formatPercent, formatRange, probabilities, titleCase, usualRange } from '../data/stations';
import type { Mode, Profile, Station } from '../data/types';
import { DayChart } from './DayChart';

interface Props {
  station: Station;
  profile: Profile | null;
  slot: number;
  mode: Mode;
  compact: boolean;
  onSlot: (slot: number) => void;
  /** Live mode: the station's live state, null if the feed doesn't have it. Undefined outside live mode. */
  live?: LiveStation | null;
}

function LiveLine({ live }: { live: LiveStation | null }) {
  if (!live) return <p className="station-live station-live-empty">No live data for this station</p>;
  const closed = !live.renting && !live.returning ? 'closed' : !live.renting ? 'not renting' : !live.returning ? 'not taking returns' : null;
  return (
    <p className="station-live">
      <i className="station-live-dot" aria-hidden="true" />
      <span>
        Right now <strong>{liveCount(live, 'bikes')}</strong> bikes · <strong>{liveCount(live, 'docks')}</strong> free docks
        {closed && <span className="muted"> · {closed}</span>}
      </span>
    </p>
  );
}

export function StationDetail({ station, profile, slot, mode, compact, onSlot, live }: Props) {
  const probs = probabilities(profile, station.id, mode);
  const typical = counts(profile, station.id, mode);
  const count = typical[slot];
  const p = probs[slot];
  const bikes = mode === 'bikes';
  const usual = usualRange(profile, station.id, mode, slot);
  return (
    <div className="station-detail">
      <div className="station-head">
        <h2>{titleCase(station.name)}</h2>
      </div>
      <div className="station-body">
        {live !== undefined && <LiveLine live={live} />}
        {count === null || p === null ? (
          <p className="station-summary muted">No typical data for this time</p>
        ) : (
          <p className="station-summary">
            <span className="station-dot" aria-hidden="true" style={{ backgroundColor: colorFor(p) }} />
            <span>
              Typically <strong>{Math.round(count)}</strong> {bikes ? 'bikes' : 'free docks'} ·{' '}
              <strong>{formatPercent(p)}</strong> chance {bikes ? 'empty' : 'full'}
            </span>
          </p>
        )}
        <div className="station-meta">
          {usual && count !== null && (
            <span className="station-tag">{`Usually ${formatRange(usual)} ${bikes ? 'bikes' : 'free docks'}`}</span>
          )}
          <span className="station-tag">Capacity {station.capacity}</span>
          {station.lowConfidence && <span className="station-tag station-tag-warn">Limited data for this station</span>}
        </div>
        <DayChart
          counts={typical}
          chances={probs}
          capacity={station.capacity}
          mode={mode}
          slot={slot}
          compact={compact}
          onSelect={onSlot}
        />
      </div>
    </div>
  );
}
