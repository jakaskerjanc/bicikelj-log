import { useState } from 'react';
import type { Station } from '../data/types';
import { Icon } from '../controls/Icon';
import { PlaceField } from './PlaceField';
import { THRESHOLD } from './plan';
import type { Risk, TimeMode, TripChoice } from './types';

export interface TripSearchProps {
  inputs: TripChoice;
  /** Takes an updater, not a value: a place can arrive (a location fix) after other inputs changed. */
  onInputs: (update: (prev: TripChoice) => TripChoice) => void;
  open: boolean;
  onOpen: () => void;
  /** Clears the trip. */
  onClose: () => void;
  /** True on mobile: while closed, only the "Where to?" pill shows. */
  collapsible: boolean;
  pickTarget: 'from' | 'to' | null;
  onPickTarget: (t: 'from' | 'to' | null) => void;
  stations: Station[];
  token: string;
  onNotice: (msg: string) => void;
}

const TIME_MODES: { mode: TimeMode; label: string }[] = [
  { mode: 'leave', label: 'Leave at' },
  { mode: 'arrive', label: 'Arrive by' },
];

const inTen = (risk: Risk) => Math.round(THRESHOLD[risk] * 10);

/** The tooltips say what each choice means: the chance a pickup or drop-off station needs. */
const RISKS: { risk: Risk; label: string; hint: string }[] = [
  { risk: 'safe', label: 'Safe', hint: `Prefer stations with a ${inTen('safe')} in 10 chance of a bike or free dock` },
  { risk: 'risky', label: 'Risky', hint: `Accept a ${inTen('risky')} in 10 chance for a shorter trip` },
];

export function TripSearch({
  inputs,
  onInputs,
  open,
  onOpen,
  onClose,
  collapsible,
  pickTarget,
  onPickTarget,
  stations,
  token,
  onNotice,
}: TripSearchProps) {
  // Closing remounts the fields, which drops a location fix that is still on its way.
  const [closes, setCloses] = useState(0);
  if (collapsible && !open) {
    return (
      <button type="button" className="trip-pill" onClick={onOpen}>
        Where to?
      </button>
    );
  }

  const field = (which: 'from' | 'to') => (
    <PlaceField
      key={`${which}-${closes}`}
      label={which === 'from' ? 'From' : 'To'}
      value={inputs[which]}
      onChange={(place) => onInputs((prev) => ({ ...prev, [which]: place }))}
      stations={stations}
      token={token}
      allowMyLocation={which === 'from'}
      onChooseOnMap={() => onPickTarget(which)}
      onNotice={onNotice}
    />
  );

  return (
    <section className="trip-search" aria-label="Trip planner">
      <div className="trip-fields">
        <div className="trip-places">
          {field('from')}
          {field('to')}
        </div>
        <button
          type="button"
          className="icon-btn"
          aria-label="Swap start and destination"
          title="Swap start and destination"
          onClick={() => onInputs((prev) => ({ ...prev, from: prev.to, to: prev.from }))}
        >
          <Icon name="swap" />
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label="Close trip"
          title="Close trip"
          onClick={() => {
            setCloses((n) => n + 1);
            onClose();
          }}
        >
          <Icon name="close" />
        </button>
      </div>
      {pickTarget && (
        <p className="trip-hint" role="status">
          {`${collapsible ? 'Tap' : 'Click'} the map to set the ${pickTarget === 'from' ? 'start' : 'destination'}`}
        </p>
      )}
      <div className="trip-row">
        <div className="segmented" role="group" aria-label="Trip time">
          {TIME_MODES.map((m) => (
            <button
              key={m.mode}
              type="button"
              aria-pressed={inputs.timeMode === m.mode}
              onClick={() => onInputs((prev) => ({ ...prev, timeMode: m.mode }))}
            >
              {m.label}
            </button>
          ))}
        </div>
        <div className="segmented" role="group" aria-label="Station choice">
          {RISKS.map((r) => (
            <button
              key={r.risk}
              type="button"
              aria-pressed={inputs.risk === r.risk}
              title={r.hint}
              onClick={() => onInputs((prev) => ({ ...prev, risk: r.risk }))}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
