interface Props {
  live: boolean;
  onChange: (live: boolean) => void;
}

/** Typical availability (any day and time) or live availability (right now), styled like the bikes/docks switch. */
export function ViewToggle({ live, onChange }: Props) {
  return (
    <div className="mode-toggle view-toggle" role="group" aria-label="Availability">
      <button type="button" aria-pressed={!live} onClick={() => onChange(false)}>
        Typical
      </button>
      <button type="button" aria-pressed={live} onClick={() => onChange(true)}>
        <i className="live-dot" aria-hidden="true" />
        Live
      </button>
    </div>
  );
}
