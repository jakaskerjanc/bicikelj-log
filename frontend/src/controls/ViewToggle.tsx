export type View = 'typical' | 'live' | 'history';

interface Props {
  view: View;
  onChange: (view: View) => void;
}

/** Typical availability (any day and time), live (right now) or recorded history, styled like the bikes/docks switch. */
export function ViewToggle({ view, onChange }: Props) {
  return (
    <div className="segmented view-toggle" role="group" aria-label="Availability">
      <button type="button" aria-pressed={view === 'typical'} onClick={() => onChange('typical')}>
        Typical
      </button>
      <button type="button" aria-pressed={view === 'live'} onClick={() => onChange('live')}>
        <i className="live-dot" aria-hidden="true" />
        Live
      </button>
      <button type="button" aria-pressed={view === 'history'} onClick={() => onChange('history')}>
        History
      </button>
    </div>
  );
}
