import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';

export const REPO_URL = 'https://github.com/jakaskerjanc/bicikelj-log';

const GITHUB_MARK =
  'M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z';

/** A round info button that opens a short explanation of the site. */
export function InfoButton() {
  const [open, setOpen] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <>
      {/* A question mark, not an "i": Mapbox's attribution button already shows an "i" on phones. */}
      <button
        type="button"
        className="info-btn"
        aria-label="About this map"
        title="About this map"
        onClick={() => setOpen(true)}
      >
        <Icon name="help" size={22} />
      </button>
      {open && (
        <div className="info-backdrop" onClick={() => setOpen(false)}>
          <div
            className="info-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="info-title"
            onClick={(e) => e.stopPropagation()}
          >
            <button ref={closeRef} type="button" className="icon-btn info-close" aria-label="Close" onClick={() => setOpen(false)}>
              <Icon name="close" />
            </button>
            <h2 id="info-title">About</h2>
            <p>
              Every 5 minutes this site records how many bikes and free docks each BicikeLJ station has. Once a day,
              the last 8 weeks are turned into a typical profile for each weekday and holidays, in 15-minute steps.
            </p>
            <p>
              <b>Typical</b> colours each station by how often it has been empty (<b>Bikes</b>) or full (
              <b>Docks</b>) at the chosen day and time. <b>Live</b> shows how many there are right now, refreshed
              every 30 seconds. <b>History</b> shows what was recorded on a past date and time.
            </p>
            <p>
              Plan a trip to get stations near your start and destination that are likely to have a bike and a free
              dock. Within the next 8 hours the chances also use the live counts (marked <b>Live forecast</b>).
            </p>
            <p>
              <b>Analytics</b> shows how the whole system is used over the recorded weeks, with past weather beside it.
            </p>
            <div className="info-footer">
              <p className="muted">Data: BicikeLJ public GBFS feed.</p>
              <a className="info-gh" href={REPO_URL} target="_blank" rel="noreferrer" aria-label="Source on GitHub" title="Source on GitHub">
                <svg viewBox="0 0 16 16" width="24" height="24" aria-hidden="true">
                  <path fill="currentColor" d={GITHUB_MARK} />
                </svg>
              </a>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
