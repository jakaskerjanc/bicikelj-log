import { useId, useState } from 'react';
import { Icon } from '../controls/Icon';
import { useIsDesktop } from '../useIsDesktop';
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
  /** The figures for this choice are still loading. */
  busy: boolean;
  onRange: (range: DateRange) => void;
  onFilter: (filter: DayFilter) => void;
}

export function Filters({ index, range, filter, busy, onRange, onFilter }: Props) {
  const preset = activePreset(range, index);
  const desktop = useIsDesktop();
  const datesId = useId();
  // On a phone the date fields stay behind a button to keep the bar short; a custom range opens them.
  const [opened, setOpened] = useState<boolean | null>(null);
  const showDates = desktop || (opened ?? preset === null);
  const pickRange = (next: DateRange) => {
    setOpened(true);
    onRange(next);
  };
  return (
    <div className={busy ? 'a-filters a-busy' : 'a-filters'}>
      <div className="a-wrap">
        <div className="a-period">
          <div className="segmented" role="group" aria-label="Period">
            {PRESETS.map((p) => (
              <button key={p.preset} type="button" aria-pressed={p.preset === preset} onClick={() => onRange(presetRange(p.preset, index))}>
                {p.label}
              </button>
            ))}
          </div>
          {!desktop && (
            <button
              type="button"
              className={preset === null ? 'a-dates-toggle a-custom' : 'a-dates-toggle'}
              aria-label="Dates"
              aria-expanded={showDates}
              aria-controls={showDates ? datesId : undefined}
              onClick={() => setOpened(!showDates)}
            >
              <Icon name="calendar" />
            </button>
          )}
        </div>
        {showDates && (
          <div className="a-dates" id={datesId}>
            <DateField label="From" value={range.from} index={index} onPick={(d) => pickRange(withFrom(range, d, index))} />
            <DateField label="To" value={range.to} index={index} onPick={(d) => pickRange(withTo(range, d, index))} />
          </div>
        )}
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
