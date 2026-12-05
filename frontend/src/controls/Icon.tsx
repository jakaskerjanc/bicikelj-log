/** The app's few line icons, drawn on one 24 px grid so every icon button looks alike. */
const PATHS = {
  close: 'M6 6l12 12M18 6L6 18',
  swap: 'M8 20V5M4 9l4-4 4 4M16 4v15M12 15l4 4 4-4',
  help: 'M9.2 9.3a2.9 2.9 0 0 1 5.6 1c0 1.9-2.8 2.4-2.8 4.2',
} as const;

export function Icon({ name, size = 20 }: { name: keyof typeof PATHS; size?: number }) {
  return (
    <svg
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
      {name === 'help' && <circle cx="12" cy="12" r="9.5" />}
      <path d={PATHS[name]} />
      {name === 'help' && <circle cx="12" cy="18" r="0.6" fill="currentColor" />}
    </svg>
  );
}
