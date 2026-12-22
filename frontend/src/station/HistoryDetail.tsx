import { colorFor } from '../data/colors';
import { readingAt, type HistoryDay } from '../data/history';
import { liveP } from '../data/live';
import { slotLabel } from '../data/slots';
import { titleCase } from '../data/stations';
import { SLOTS_PER_DAY, type Mode, type Station } from '../data/types';
import type { LoadStatus } from '../data/useTypical';
import { formatClock, ljubljanaInstant, minutesToTime } from '../trip/time';
import { DayChart } from './DayChart';

// Polls are stamped a few seconds either side of the minute, and formatClock drops seconds: 3:59:50 reads as 4:00.
const toNearestMinute = (t: Date) => new Date(Math.round(t.getTime() / 60_000) * 60_000);

interface Props {
  station: Station;
  day: HistoryDay | null;
  status: LoadStatus;
  /** The asked moment: a Ljubljana date and minutes after midnight. */
  date: string | null;
  minutes: number;
  mode: Mode;
  compact: boolean;
  onMinutes: (minutes: number) => void;
}

/** What the station actually had at the asked moment, with that day's recorded counts as the chart. */
export function HistoryDetail({ station, day, status, date, minutes, mode, compact, onMinutes }: Props) {
  const asked = date === null ? null : ljubljanaInstant(date, minutesToTime(minutes));
  const reading = day && asked ? readingAt(day, station.id, asked) : null;
  const what = mode === 'bikes' ? 'bikes' : 'free docks';
  const slots = Array.from({ length: SLOTS_PER_DAY }, (_, slot) =>
    day && date ? readingAt(day, station.id, ljubljanaInstant(date, minutesToTime(slot * 15))) : null,
  );
  const colorValues = slots.map((r) => (r ? liveP({ ...r, renting: true, returning: true }, mode) : null));
  return (
    <div className="station-detail">
      <div className="station-head">
        <h2>{titleCase(station.name)}</h2>
      </div>
      <div className="station-body">
        {status === 'loading' ? (
          <p className="station-summary muted">Loading history…</p>
        ) : status === 'error' ? (
          <p className="station-summary muted">Couldn&apos;t load history</p>
        ) : !reading || !asked ? (
          <p className="station-summary muted">No data recorded around {asked ? formatClock(asked) : 'this time'}</p>
        ) : (
          <>
            <p className="station-summary">
              <span
                className="station-dot"
                aria-hidden="true"
                style={{ backgroundColor: colorFor(liveP({ ...reading, renting: true, returning: true }, mode)) }}
              />
              <span>
                <strong>{reading.bikes}</strong> bikes · <strong>{reading.docks}</strong> free docks
              </span>
            </p>
            <p className="station-recorded muted">Recorded {formatClock(toNearestMinute(reading.recordedAt))}</p>
          </>
        )}
        <div className="station-meta">
          <span className="station-tag">Capacity {station.capacity}</span>
        </div>
        <DayChart
          counts={slots.map((r) => (r ? (mode === 'bikes' ? r.bikes : r.docks) : null))}
          chances={colorValues}
          capacity={station.capacity}
          mode={mode}
          slot={Math.floor(minutes / 15)}
          compact={compact}
          onSelect={(slot) => onMinutes(slot * 15)}
          // Recorded values are shown as they were: no averaging over the wider phone bars.
          group={(values, size) => values.filter((_, i) => i % size === 0)}
          label={(slot, count) => `${slotLabel(slot)}: ${count === null ? 'no data' : `${count} ${what}`}`}
        />
      </div>
    </div>
  );
}
