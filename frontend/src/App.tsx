import { useCallback, useEffect, useMemo, useState } from 'react';
import { AnalyticsLink } from './analytics/AnalyticsLink';
import { LIVE_STATUS_URL } from './config';
import { InfoButton } from './controls/InfoButton';
import { TypicalPanel } from './controls/TypicalPanel';
import type { View } from './controls/ViewToggle';
import { snapshotAt } from './data/history';
import { NO_LIVE, isStale } from './data/live';
import type { Day, Mode } from './data/types';
import { useHistory } from './data/useHistory';
import { useLive } from './data/useLive';
import { useTypical } from './data/useTypical';
import { StationMap, type EndpointRole } from './map/StationMap';
import { BottomSheet } from './station/BottomSheet';
import { HistoryDetail } from './station/HistoryDetail';
import { StationDetail } from './station/StationDetail';
import { OUTSIDE_NOTICE, insideLjubljana } from './trip/boundary';
import { dayName, nowInLjubljana } from './data/slots';
import { formatClock, ljubljanaInstant, minutesToTime, tripWhen, weekdayOf } from './trip/time';
import { TripResultView } from './trip/TripResultView';
import { TripSearch } from './trip/TripSearch';
import type { LngLat, TripChoice, TripInputs } from './trip/types';
import { useTrip } from './trip/useTrip';
import { useIsDesktop } from './useIsDesktop';

interface Props {
  baseUrl: string;
  mapboxToken: string;
  initialDay: Day;
  initialSlot: number;
  /** The time at page load; the app keeps its own clock from here. */
  now: Date;
  /** The live GBFS station_status feed. */
  liveUrl?: string;
  /** False while another page covers the map app, which stays mounted: nothing is polled then. */
  active?: boolean;
}

const NOTICE_MS = 3000;
const CLOCK_REFRESH_MS = 60_000;

// The route is fitted into the part of the map the trip UI leaves free.
/** Desktop: the map occupies its own pane beside the sidebar, so uniform breathing room frames the route. */
const DESKTOP_FIT_PADDING = { top: 60, right: 60, bottom: 60, left: 60 };
/** Mobile: the open trip card covers the top; used until it has been measured. */
const TOP_CARD_FALLBACK_PX = 220;
const TOP_CARD_GAP_PX = 24;

/** The current time, re-read every minute and whenever the tab comes back, so a tab left open past midnight stays right. */
function useNow(initial: Date): Date {
  const [now, setNow] = useState(initial);
  useEffect(() => {
    const refresh = () => setNow(new Date());
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    const timer = setInterval(refresh, CLOCK_REFRESH_MS);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', refresh);
    };
  }, []);
  return now;
}

/** A callback ref for an element, and that element's height once it has been laid out (null before). */
function useHeight(): [(el: HTMLDivElement | null) => void, number | null] {
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const [height, setHeight] = useState<number | null>(null);
  useEffect(() => {
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setHeight(Math.ceil(entry.contentRect.height)));
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return [setElement, height];
}

export function App({ baseUrl, mapboxToken, initialDay, initialSlot, now: initialNow, liveUrl = LIVE_STATUS_URL, active = true }: Props) {
  const now = useNow(initialNow);
  const [day, setDay] = useState<Day>(initialDay);
  const [slot, setSlot] = useState(initialSlot);
  const [mode, setMode] = useState<Mode>('bikes');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const { meta, profile, profiles, status, allStatus, retry } = useTypical(baseUrl, day);
  const desktop = useIsDesktop();

  const [tripChoice, setTripChoice] = useState<TripChoice>({ from: null, to: null, timeMode: 'leave', risk: 'safe' });
  // One day and time picker for both: the trip leaves (or arrives) at the availability panel's day and slot.
  const tripTime = tripWhen(day, slot, now);
  const tripInputs: TripInputs = { ...tripChoice, ...tripTime };
  const [tripOpen, setTripOpen] = useState(false);
  const [pickTarget, setPickTarget] = useState<'from' | 'to' | null>(null);
  // The id makes each notice a new object, so two identical ones each get the full time on screen.
  const [notice, setNotice] = useState<{ text: string; id: number } | null>(null);
  const showNotice = useCallback((text: string) => setNotice((prev) => ({ text, id: (prev?.id ?? 0) + 1 })), []);

  const [topCardRef, topCardHeight] = useHeight();
  const fitPadding = useMemo(
    () =>
      desktop
        ? DESKTOP_FIT_PADDING
        : { top: (topCardHeight ?? TOP_CARD_FALLBACK_PX) + TOP_CARD_GAP_PX, right: 40, bottom: 40, left: 40 },
    [desktop, topCardHeight],
  );

  // Live mode colours the map by the stations' current counts. While a trip is shown the map follows the trip
  // instead, so live mode steps aside and comes back when it is closed; the feed is still read (and refreshed)
  // for the trip, whose chances near the current time are live-adjusted (see trip/nowcast.ts).
  // History likewise steps aside for a trip.
  const [view, setView] = useState<View>('typical');
  const tripWanted = tripChoice.from !== null && tripChoice.to !== null;
  const showLive = view === 'live' && !tripWanted;
  const showHistory = view === 'history' && !tripWanted;
  const liveData = useLive(liveUrl, active && (showLive || tripWanted));

  const trip = useTrip(mapboxToken, tripInputs, meta, profiles, tripWanted ? liveData.live : null);
  const planning = trip.status !== 'idle';
  const [historyDate, setHistoryDate] = useState<string | null>(null);
  const [historyMinutes, setHistoryMinutes] = useState(initialSlot * 15);
  const history = useHistory(baseUrl, historyDate, showHistory);
  const historyMap = useMemo(
    () =>
      history.day && history.date
        ? snapshotAt(history.day, ljubljanaInstant(history.date, minutesToTime(historyMinutes)))
        : NO_LIVE,
    [history.day, history.date, historyMinutes],
  );
  const mapLive = showLive ? (liveData.live ?? NO_LIVE) : showHistory ? historyMap : null;
  // History opens at the time of day already on screen.
  const changeView = (next: View) => {
    if (next === 'history' && view !== 'history') setHistoryMinutes(slot * 15);
    setView(next);
  };
  // The station chart follows the clock in live mode, so its marker shows where today's typical day is now.
  useEffect(() => {
    if (!showLive) return;
    const current = nowInLjubljana(now);
    setDay(current.day);
    setSlot(current.slot);
  }, [showLive, now]);
  // The same object for as long as the result is unchanged, so the map doesn't redraw on every render.
  const tripResult = trip.status === 'ready' ? trip.result : null;
  const fromAt = tripInputs.from?.at ?? null;
  const toAt = tripInputs.to?.at ?? null;
  const endpoints = useMemo(() => ({ from: fromAt, to: toAt }), [fromAt, toAt]);
  const showBoundary = (!desktop && tripOpen) || pickTarget !== null || fromAt !== null || toAt !== null;

  // A station outline left over from before the trip would sit on a trip station, and a selected station
  // would bring its sheet back up once the trip is closed.
  useEffect(() => {
    if (planning) setSelectedId(null);
  }, [planning, tripResult]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  /** Set the start or destination to a point chosen on the map; false (with a notice) if it is outside Ljubljana. */
  const placeOnMap = useCallback(
    (role: EndpointRole, at: LngLat): boolean => {
      if (!insideLjubljana(at)) {
        showNotice(OUTSIDE_NOTICE);
        return false;
      }
      setTripChoice((prev) => ({ ...prev, [role]: { name: 'Point on map', detail: '', at } }));
      setPickTarget((target) => (target === role ? null : target));
      return true;
    },
    [showNotice],
  );

  const onPick = useCallback(
    (at: LngLat) => {
      if (pickTarget) placeOnMap(pickTarget, at);
    },
    [pickTarget, placeOnMap],
  );

  // Clicking a pin moves it with the next map click; clicking it again cancels that.
  const onEndpointClick = useCallback((role: EndpointRole) => {
    setPickTarget((target) => (target === role ? null : role));
  }, []);

  const closeTrip = () => {
    setTripChoice((prev) => ({ ...prev, from: null, to: null }));
    setPickTarget(null);
    setTripOpen(false);
    setSelectedId(null);
  };

  const station = meta?.stations.find((s) => s.id === selectedId) ?? null;
  const detail = station && (showHistory ? (
    <HistoryDetail
      station={station}
      day={history.day}
      status={history.status}
      date={history.date}
      minutes={historyMinutes}
      mode={mode}
      compact={!desktop}
      onMinutes={setHistoryMinutes}
    />
  ) : (
    <StationDetail
      station={station}
      profile={profile}
      slot={slot}
      mode={mode}
      compact={!desktop}
      onSlot={setSlot}
      live={mapLive ? (mapLive.stations[station.id] ?? null) : undefined}
    />
  ));

  const availability = (
    <TypicalPanel
      day={day}
      slot={slot}
      mode={mode}
      onDay={setDay}
      onSlot={setSlot}
      onMode={setMode}
      status={status}
      daysUsed={profile?.days_used ?? null}
      onRetry={retry}
      live={
        showLive
          ? {
              status: liveData.status,
              updatedAt: liveData.live?.updatedAt ?? null,
              stale: isStale(liveData.live?.updatedAt ?? null, now),
              onRetry: liveData.retry,
            }
          : undefined
      }
      history={
        showHistory
          ? {
              status: history.status,
              date: history.date,
              days: history.days,
              minutes: historyMinutes,
              onDate: setHistoryDate,
              onMinutes: setHistoryMinutes,
              onRetry: history.retry,
            }
          : undefined
      }
      onView={changeView}
      tripLabel={
        planning
          ? `${tripChoice.timeMode === 'leave' ? 'Leave at' : 'Arrive by'} ${dayName(weekdayOf(tripTime.date))}, ${formatClock(
              ljubljanaInstant(tripTime.date, tripTime.time),
            )}`
          : undefined
      }
    />
  );

  // A failed background prefetch would otherwise leave "Planning…" up forever.
  const tripBody = !planning ? null : allStatus === 'error' ? (
    <div className="trip-status">
      <p>Couldn&apos;t load availability.</p>
      <button type="button" className="trip-retry" onClick={retry}>
        Retry
      </button>
    </div>
  ) : (
    <TripResultView state={trip} inputs={tripInputs} now={now} />
  );

  const search = (collapsible: boolean) => (
    <TripSearch
      inputs={tripChoice}
      onInputs={setTripChoice}
      open={tripOpen}
      onOpen={() => setTripOpen(true)}
      onClose={closeTrip}
      collapsible={collapsible}
      pickTarget={pickTarget}
      onPickTarget={setPickTarget}
      stations={meta?.stations ?? []}
      token={mapboxToken}
      onNotice={showNotice}
    />
  );

  return (
    <div className={desktop ? 'app app-desktop' : 'app app-mobile'}>
      {desktop ? (
        <>
          <aside className="side" aria-label="Controls and trip planner">
            <header className="side-head">
              <div className="side-brand">
                <span>BicikeLJ Availability Predictor</span>
              </div>
              {showLive && <span className="side-pill side-pill-live">Live feed</span>}
            </header>
            <div className="side-scroll">
              {availability}
              <div className="side-section">{search(false)}</div>
              {tripBody && (
                <section className="trip-result-card" aria-label="Trip result">
                  {tripBody}
                </section>
              )}
            </div>
          </aside>
          <div className="map-stage">
            <StationMap
              token={mapboxToken}
              meta={meta}
              profile={profile}
              slot={slot}
              mode={mode}
              live={mapLive}
              selectedId={selectedId}
              onSelect={setSelectedId}
              popup={detail}
              compact={false}
              trip={tripResult}
              endpoints={endpoints}
              showBoundary={showBoundary}
              onPick={pickTarget ? onPick : null}
              onMoveEndpoint={placeOnMap}
              onEndpointClick={onEndpointClick}
              fitPadding={fitPadding}
            />
            <AnalyticsLink />
            <InfoButton />
            {notice && (
              <div role="alert" className="toast">
                {notice.text}
              </div>
            )}
          </div>
        </>
      ) : (
        <>
          <StationMap
            token={mapboxToken}
            meta={meta}
            profile={profile}
            slot={slot}
            mode={mode}
            live={mapLive}
            selectedId={selectedId}
            onSelect={setSelectedId}
            popup={null}
            compact
            trip={tripResult}
            endpoints={endpoints}
            showBoundary={showBoundary}
            onPick={pickTarget ? onPick : null}
            onMoveEndpoint={placeOnMap}
            onEndpointClick={onEndpointClick}
            fitPadding={fitPadding}
          />
          {detail && !planning && <BottomSheet onClose={() => setSelectedId(null)}>{detail}</BottomSheet>}
          <div className="trip-top" ref={topCardRef}>
            {search(true)}
          </div>
          {planning && <div className="trip-dock">{tripBody}</div>}
          {availability}
          {/* On mobile the open trip card spans the top, so the button steps aside while it is open. */}
          {!tripOpen && (
            <>
              <AnalyticsLink />
              <InfoButton />
            </>
          )}
          {notice && (
            <div role="alert" className="toast">
              {notice.text}
            </div>
          )}
        </>
      )}
    </div>
  );
}
