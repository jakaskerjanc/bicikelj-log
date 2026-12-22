/** The app's few line icons, drawn on one 24 px grid so every icon button looks alike. */
const PATHS = {
  close: 'M6 6l12 12M18 6L6 18',
  swap: 'M8 20V5M4 9l4-4 4 4M16 4v15M12 15l4 4 4-4',
  help: 'M9.2 9.3a2.9 2.9 0 0 1 5.6 1c0 1.9-2.8 2.4-2.8 4.2',
  alert: 'M12 7.5v5.5',
  chart: 'M4 4v16h16M9 16v-5M13.5 16V8M18 16v-7',
  back: 'M19 12H5M11 6l-6 6 6 6',
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v5M16 3v5',
} as const;

/** Icons drawn inside a ring, with a dot below their stroke (the question mark's and the exclamation mark's). */
const RINGED: Partial<Record<keyof typeof PATHS, number>> = { help: 18, alert: 16.5 };

export function Icon({ name, size = 20 }: { name: keyof typeof PATHS; size?: number }) {
  const dotY = RINGED[name];
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {dotY !== undefined && <circle cx="12" cy="12" r="9.5" />}
      <path d={PATHS[name]} />
      {dotY !== undefined && <circle cx="12" cy={dotY} r="0.6" fill="currentColor" />}
    </svg>
  );
}
