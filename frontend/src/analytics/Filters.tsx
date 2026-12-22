import type { AnalyticsIndex } from './data';
import { activePreset, presetRange, withFrom, withTo, type DateRange, type DayFilter, type Preset } from './range';

const PRESETS: { preset: Preset; label: string }[] = [
  { preset: '4w', label: '4 weeks' },
  { preset: '3m', label: '3 months' },
  { preset: 'all', label: 'All' },
];

const DAY_FILTERS: { filter: DayFilter; label: string }[] = [
  { filter: 'all', label: 'All days' },
  { filter: 'weekday', label: 'Weekdays' },
  { filter: 'off', label: 'Weekends & holidays' },
];

interface Props {
  index: AnalyticsIndex;
  range: DateRange;
  filter: DayFilter;
  onRange: (range: DateRange) => void;
  onFilter: (filter: DayFilter) => void;
}

export function Filters({ index, range, filter, onRange, onFilter }: Props) {
  const preset = activePreset(range, index);
  const dateField = (label: string, value: string, change: (date: string) => DateRange) => (
    <label className="a-date">
      <span>{label}</span>
      <input
        type="date"
        value={value}
        min={index.first}
        max={index.last}
        onChange={(e) => onRange(change(e.target.value))}
      />
    </label>
  );
  return (
    <div className="a-filters">
      <div className="a-wrap">
        <div className="segmented" role="group" aria-label="Period">
          {PRESETS.map((p) => (
            <button key={p.preset} type="button" aria-pressed={p.preset === preset} onClick={() => onRange(presetRange(p.preset, index))}>
              {p.label}
            </button>
          ))}
        </div>
        <div className="a-dates">
          {dateField('From', range.from, (d) => withFrom(range, d, index))}
          {dateField('To', range.to, (d) => withTo(range, d, index))}
        </div>
        <div className="segmented" role="group" aria-label="Days">
          {DAY_FILTERS.map((f) => (
            <button key={f.filter} type="button" aria-pressed={f.filter === filter} onClick={() => onFilter(f.filter)}>
              {f.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
