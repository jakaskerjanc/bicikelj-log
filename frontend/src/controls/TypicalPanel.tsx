import { dayName, slotLabel } from '../data/slots';
import type { Day, Mode } from '../data/types';
import type { LoadStatus } from '../data/useTypical';
import { formatClock, formatDay, ljubljanaInstant, minutesToTime } from '../trip/time';
import { DayChips } from './DayChips';
import { HistoryPicker } from './HistoryPicker';
import { Legend } from './Legend';
import { ModeToggle } from './ModeToggle';
import { TimeSlider } from './TimeSlider';
import { ViewToggle, type View } from './ViewToggle';

/** Below this many (recency-weighted) days of history the profile is flagged as thin. */
export const LIMITED_DATA_DAYS = 2;

/** Live mode's state, for the panel: what the map shows instead of the typical day and time. */
export interface LivePanelState {
  status: LoadStatus;
  /** When the shown data was last updated; null before the first answer. */
  updatedAt: Date | null;
  /** The shown data is old enough that the feed may be stuck (see LIVE_STALE_MS). */
  stale: boolean;
  onRetry: () => void;
}

/** History mode's state, for the panel: the asked date and time, and what is published. */
export interface HistoryPanelState {
  status: LoadStatus;
  date: string | null;
  /** Published days, oldest first. */
  days: string[];
  minutes: number;
  onDate: (date: string) => void;
  onMinutes: (minutes: number) => void;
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
  /** Set while history mode is on: the panel picks a date and time in place of the day and time slot. */
  history?: HistoryPanelState;
  /** Switches between typical, live and history. */
  onView: (view: View) => void;
}

/**
 * The live feed's state: loading before the first answer, when the data was updated (flagged if stale), or an
 * error with Retry that still says how old the data left on the map is.
 */
function LiveStatus({ live }: { live: LivePanelState }) {
  const shown = live.updatedAt && formatClock(live.updatedAt);
  if (live.status === 'error') {
    return (
      <span className="error" role="alert">
        {shown ? `Couldn't refresh · data from ${shown}` : "Couldn't load live data."}{' '}
        <button type="button" onClick={live.onRetry}>
          Retry
        </button>
      </span>
    );
  }
  if (live.status === 'loading' || !shown) {
    return <span className="skeleton" role="status" aria-label="Loading live data" />;
  }
  if (live.stale) {
    return (
      <span className="error" role="alert">
        May be out of date · updated {shown}
      </span>
    );
  }
  return <span className="muted">Updated {shown}</span>;
}

function HistoryStatus({ history }: { history: HistoryPanelState }) {
  const { status, date, days, minutes } = history;
  if (status === 'error') {
    return (
      <span className="error" role="alert">
        Couldn't load history.{' '}
        <button type="button" onClick={history.onRetry}>
          Retry
        </button>
      </span>
    );
  }
  if (status === 'loading') return <span className="skeleton" role="status" aria-label="Loading history" />;
  if (date === null) return <span className="muted">No history yet</span>;
  if (!days.includes(date)) return <span className="muted">No data for this day</span>;
  const at = ljubljanaInstant(date, minutesToTime(minutes));
  return <span className="when">{`${formatDay(date)}, ${formatClock(at)}`}</span>;
}

export function TypicalPanel(props: TypicalPanelProps) {
  const { day, slot, mode, status, daysUsed, tripLabel } = props;
  const planning = tripLabel !== undefined;
  const live = planning ? undefined : props.live;
  const history = planning ? undefined : props.history;
  const view: View = live ? 'live' : history ? 'history' : 'typical';
  const label = planning
    ? 'Trip day and time'
    : { typical: 'Typical availability', live: 'Live availability', history: 'Recorded availability' }[view];
  return (
    <section className="panel" aria-label={label}>
      {!planning && (
        <div className="panel-row panel-switches">
          <h1 className="visually-hidden">{label}</h1>
          <ViewToggle view={view} onChange={props.onView} />
          <ModeToggle mode={mode} onChange={props.onMode} />
        </div>
      )}
      {history && (
        <div className="panel-row panel-time">
          <HistoryPicker
            date={history.date}
            first={history.days[0]}
            last={history.days.at(-1)}
            minutes={history.minutes}
            onDate={history.onDate}
            onMinutes={history.onMinutes}
          />
        </div>
      )}
      {view === 'typical' && (
        <div className="panel-row panel-time">
          <DayChips day={day} onChange={props.onDay} />
          <TimeSlider slot={slot} onChange={props.onSlot} />
        </div>
      )}
      <div className="panel-row panel-status">
        {live ? (
          <>
            <Legend mode={mode} live />
            <span className="panel-status-end">
              <LiveStatus live={live} />
            </span>
          </>
        ) : history ? (
          <>
            <HistoryStatus history={history} />
            <span className="panel-status-end">
              <Legend mode={mode} live />
            </span>
          </>
        ) : (
          <>
            <span className="when">{tripLabel ?? `${dayName(day)}, ${slotLabel(slot)}`}</span>
            {status === 'loading' && <span className="skeleton" role="status" aria-label="Loading data" />}
            {status === 'error' && (
              <span className="error" role="alert">
                Couldn't load availability.{' '}
                <button type="button" onClick={props.onRetry}>
                  Retry
                </button>
              </span>
            )}
            {status === 'ready' && daysUsed !== null && daysUsed < LIMITED_DATA_DAYS && (
              <span className="muted">Limited data</span>
            )}
            {/* With the day's data missing nothing on the map is coloured, so the legend steps aside for the error
                and the row stays on one line. */}
            {!planning && status !== 'error' && (
              <span className="panel-status-end">
                <Legend mode={mode} />
              </span>
            )}
          </>
        )}
      </div>
    </section>
  );
}
