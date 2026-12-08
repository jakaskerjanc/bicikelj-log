import type { ReactNode } from 'react';
import { Icon } from '../controls/Icon';
import { colorFor } from '../data/colors';
import { formatRange, titleCase } from '../data/stations';
import type { StationOdds, TripInputs } from './types';
import { formatClock, formatDateOption, ljubljanaDate, ljubljanaInstant } from './time';
import type { TripState } from './useTrip';

export interface TripResultViewProps {
  state: TripState;
  inputs: TripInputs;
  now: Date;
}

const minutes = (seconds: number) => Math.max(1, Math.round(seconds / 60));

/**
 * `Bike likely · 9 in 10`. The count is rounded down, so the word and the number always agree (likely is 9,
 * possible 5..8, unlikely 1..4); it stays within 1..9 because no profile can promise 0 or 10.
 */
function chanceLabel(noun: 'Bike' | 'Free dock', chance: number | null): string {
  if (chance === null) return `${noun} chance unknown`;
  const word = chance >= 0.9 ? 'likely' : chance >= 0.5 ? 'possible' : 'unlikely';
  return `${noun} ${word} · ${Math.min(9, Math.max(1, Math.floor(chance * 10 + 1e-9)))} in 10`;
}

/** Whether a figure is a live-adjusted forecast or the typical value, and the live forecast count if any. */
function sourceLabel(noun: 'Bike' | 'Free dock', odds: StationOdds): string {
  const unit = noun === 'Bike' ? 'bikes' : 'free docks';
  const expected = odds.expected === null ? '' : ` · ≈${Math.round(odds.expected)} ${unit}`;
  if (odds.liveAdjusted) return `Live forecast${expected}`;
  if (odds.expected !== null) return `Typical chance${expected} (live)`;
  return odds.usual === null ? 'Typical' : `Typical · usually ${formatRange(odds.usual)} ${unit}`;
}

function Chance({ noun, odds }: { noun: 'Bike' | 'Free dock'; odds: StationOdds }) {
  return (
    <>
      <ChanceBadge noun={noun} odds={odds} />
      {odds.chance !== null && <span className="trip-source muted">{sourceLabel(noun, odds)}</span>}
    </>
  );
}

function ChanceBadge({ noun, odds }: { noun: 'Bike' | 'Free dock'; odds: StationOdds }) {
  return (
    <span className={odds.acceptable ? 'trip-chance' : 'trip-chance warn'}>
      {/* Not by colour alone: a station below the chosen risk level is also marked with an icon. */}
      {!odds.acceptable && <Icon name="alert" size={14} />}
      {/* The bucket colour sits on a dot: as text colour, the yellow would be unreadable on white. */}
      {odds.chance !== null && (
        <span className="trip-chance-dot" aria-hidden="true" style={{ backgroundColor: colorFor(1 - odds.chance) }} />
      )}
      {chanceLabel(noun, odds.chance)}
    </span>
  );
}

function Row({ mode, children }: { mode: 'walk' | 'bike'; children: ReactNode }) {
  return <li className={`trip-leg trip-leg-${mode}`}>{children}</li>;
}

export function TripResultView({ state, inputs, now }: TripResultViewProps) {
  if (state.status === 'idle') return null;
  if (state.status === 'loading') return <p className="trip-status">Planning…</p>;
  if (state.status === 'error') {
    return (
      <div className="trip-status">
        <p>Couldn&apos;t get the route.</p>
        <button type="button" className="trip-retry" onClick={state.retry}>
          Retry
        </button>
      </div>
    );
  }

  const { result } = state;
  if (result.kind === 'no-station') {
    const end = result.end === 'start' ? 'start' : 'destination';
    return <p className="trip-status">{`No station within 1 km of the ${end}. Pick a point closer to a station.`}</p>;
  }

  const destination = inputs.to?.name ?? '';
  const depart = formatClock(result.depart);
  const day = formatDateOption(ljubljanaDate(result.depart), ljubljanaDate(now));
  const passed = ljubljanaInstant(inputs.date, inputs.time).getTime() < now.getTime();
  const total = minutes((result.arrive.getTime() - result.depart.getTime()) / 1000);

  return (
    <div className="trip-result">
      {result.kind === 'walk' && <p className="trip-note">Walking is faster</p>}
      <p className="trip-header">
        <strong>{`${day} · ${depart} → ${formatClock(result.arrive)}`}</strong> <span>{`${total} min`}</span>
      </p>
      {passed && <p className="trip-note warn">This time has already passed. Pick a later time or another day.</p>}
      {result.kind === 'bike' && inputs.timeMode === 'arrive' && (
        <p className="trip-note">{`Leave by ${depart} to arrive by ${formatClock(result.arrive)}`}</p>
      )}
      {result.kind === 'bike' && result.limitedData && <p className="trip-note muted">Limited data</p>}
      <ol className="trip-legs">
        {result.kind === 'walk' ? (
          <Row mode="walk">
            <span>{`Walk ${minutes(result.legs[0].durationS)} min to ${destination}`}</span>
          </Row>
        ) : (
          <>
            <Row mode="walk">
              <span>{`Walk ${minutes(result.legs[0].durationS)} min to ${titleCase(result.pickup.station.name)}`}</span>
              <Chance noun="Bike" odds={result.pickup} />
            </Row>
            <Row mode="bike">
              <span>{`Ride ${minutes(result.legs[1].durationS)} min to ${titleCase(result.dropoff.station.name)}`}</span>
              <Chance noun="Free dock" odds={result.dropoff} />
            </Row>
            <Row mode="walk">
              <span>{`Walk ${minutes(result.legs[2].durationS)} min to ${destination}`}</span>
            </Row>
          </>
        )}
      </ol>
    </div>
  );
}
