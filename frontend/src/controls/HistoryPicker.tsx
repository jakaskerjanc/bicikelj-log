import { minutesToTime } from '../trip/time';
import { TimeTicks } from './TimeTicks';

interface Props {
  date: string | null;
  /** First and last published day, the date field's bounds. */
  first: string | undefined;
  last: string | undefined;
  minutes: number;
  onDate: (date: string) => void;
  onMinutes: (minutes: number) => void;
}

const STEP_MINUTES = 5; // the poll interval

/** Any date and time of day: typed, or dragged in 5-minute steps. */
export function HistoryPicker({ date, first, last, minutes, onDate, onMinutes }: Props) {
  const max = 24 * 60 - STEP_MINUTES;
  return (
    <>
      <div className="history-fields">
        <input
          type="date"
          aria-label="Date"
          value={date ?? ''}
          min={first}
          max={last}
          onChange={(e) => e.target.value && onDate(e.target.value)}
        />
        <input
          type="time"
          aria-label="Time"
          value={minutesToTime(minutes)}
          onChange={(e) => {
            const [h, m] = e.target.value.split(':').map(Number);
            if (e.target.value) onMinutes(h * 60 + m);
          }}
        />
      </div>
      <div className="time-slider">
        <input
          type="range"
          min={0}
          max={max}
          step={STEP_MINUTES}
          value={minutes}
          aria-label="Time of day"
          aria-valuetext={minutesToTime(minutes)}
          onChange={(e) => onMinutes(Number(e.target.value))}
        />
        <TimeTicks span={max / 15} />
      </div>
    </>
  );
}
