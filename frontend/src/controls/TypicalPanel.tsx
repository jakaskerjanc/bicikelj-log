import { dayName, slotLabel } from '../data/slots';
import type { Day, Mode } from '../data/types';
import type { LoadStatus } from '../data/useTypical';
import { formatClock } from '../trip/time';
import { DayChips } from './DayChips';
import { Legend } from './Legend';
import { ModeToggle } from './ModeToggle';
import { TimeSlider } from './TimeSlider';

/** Below this many (recency-weighted) days of history the profile is flagged as thin. */
export const LIMITED_DATA_DAYS = 2;

/** Live mode's state, for the panel: what the map shows instead of the typical day and time. */
export interface LivePanelState {
  status: LoadStatus;
  /** When the operator last updated the feed; null before the first answer or if the feed didn't say. */
  updatedAt: Date | null;
  onRetry: () => void;
}

export interface TypicalPanelProps {
  day: Day;
  slot: number;
  mode: Mode;
  onDay: (day: Day) => void;
  onSlot: (slot: number) => void;
  onMode: (mode: Mode) => void;
  status: LoadStatus;
  daysUsed: number | null;
  onRetry: () => void;
  /**
   * Set while a trip is planned: the panel is then only the trip's day and time picker, labelled with this
   * (e.g. `Leave at Tuesday, 6:15 PM`), without the availability title, legend, bikes/docks toggle and live
   * toggle, which the map doesn't follow during a trip.
   */
  tripLabel?: string;
  /** Set while live mode is on: the panel shows the live feed's state in place of the day and time picker. */
  live?: LivePanelState;
  /** Turns live mode on or off; without it there is no Live button. */
  onLive?: (on: boolean) => void;
}

function LiveStatusRow({ live }: { live: LivePanelState }) {
  return (
    <>
      <span className="when">
        {live.updatedAt ? `Updated ${formatClock(live.updatedAt)}` : live.status === 'loading' ? 'Right now' : 'Live'}
      </span>
      {live.status === 'loading' && <span className="skeleton" role="status" aria-label="Loading live data" />}
      {live.status === 'error' && (
        <span className="error" role="alert">
          Couldn't load live data.{' '}
          <button type="button" onClick={live.onRetry}>
            Retry
          </button>
        </span>
      )}
    </>
  );
}

export function TypicalPanel(props: TypicalPanelProps) {
  const { day, slot, mode, status, daysUsed, tripLabel, onLive } = props;
  const live = tripLabel === undefined ? props.live : undefined;
  const label =
    tripLabel !== undefined ? 'Trip day and time' : live ? 'Live availability' : 'Typical availability';
  return (
    <section className="panel" aria-label={label}>
      {tripLabel === undefined && (
        <div className="panel-row">
          <h1 className="panel-title">{label}</h1>
          <Legend mode={mode} />
          <ModeToggle mode={mode} onChange={props.onMode} />
        </div>
      )}
      {!live && (
        <div className="panel-row panel-time">
          <DayChips day={day} onChange={props.onDay} />
          <TimeSlider slot={slot} onChange={props.onSlot} />
        </div>
      )}
      <div className="panel-row panel-status">
        {live ? (
          <LiveStatusRow live={live} />
        ) : (
          <>
            <span className="when">{tripLabel ?? `${dayName(day)}, ${slotLabel(slot)}`}</span>
            {status === 'loading' && <span className="skeleton" role="status" aria-label="Loading data" />}
            {status === 'error' && (
              <span className="error" role="alert">
                Couldn't load data.{' '}
                <button type="button" onClick={props.onRetry}>
                  Retry
                </button>
              </span>
            )}
            {status === 'ready' && daysUsed !== null && daysUsed < LIMITED_DATA_DAYS && (
              <span className="muted">Limited data</span>
            )}
          </>
        )}
        {tripLabel === undefined && onLive && (
          <button
            type="button"
            className="live-toggle"
            aria-pressed={live !== undefined}
            title={live ? 'Back to typical availability' : 'Show what the stations have right now'}
            onClick={() => onLive(live === undefined)}
          >
            <i aria-hidden="true" />
            Live
          </button>
        )}
      </div>
    </section>
  );
}
