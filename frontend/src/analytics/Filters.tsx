import { useState } from 'react';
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

interface DateFieldProps {
  label: string;
  value: string;
  index: AnalyticsIndex;
  onPick: (date: string) => void;
}

/**
 * A date typed by hand passes through values like year 0002, so only a published date is applied while typing;
 * anything else is clamped when the field is left.
 */
function DateField({ label, value, index, onPick }: DateFieldProps) {
  const [draft, setDraft] = useState(value);
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    setDraft(value);
  }
  return (
    <label className="a-date">
      <span>{label}</span>
      <input
        type="date"
        value={draft}
        min={index.first}
        max={index.last}
        onChange={(e) => {
          const next = e.target.value;
          setDraft(next);
          if (next >= index.first && next <= index.last) onPick(next);
        }}
        onBlur={() => {
          setDraft(value);
          if (draft && draft !== value) onPick(draft);
        }}
      />
    </label>
  );
}

interface Props {
  index: AnalyticsIndex;
  range: DateRange;
  filter: DayFilter;
  onRange: (range: DateRange) => void;
  onFilter: (filter: DayFilter) => void;
}

export function Filters({ index, range, filter, onRange, onFilter }: Props) {
  const preset = activePreset(range, index);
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
          <DateField label="From" value={range.from} index={index} onPick={(d) => onRange(withFrom(range, d, index))} />
          <DateField label="To" value={range.to} index={index} onPick={(d) => onRange(withTo(range, d, index))} />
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
