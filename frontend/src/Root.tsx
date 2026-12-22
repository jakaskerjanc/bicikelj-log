// Switches between the map app and the Analytics page at #analytics. A hash needs no router, and Back works.

import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { AnalyticsPage } from './analytics/AnalyticsPage';
import { App } from './App';

const HASH = '#analytics';

function useAnalyticsHash(): boolean {
  const [on, setOn] = useState(() => window.location.hash === HASH);
  useEffect(() => {
    const update = () => setOn(window.location.hash === HASH);
    update();
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  return on;
}

export function Root(props: Omit<ComponentProps<typeof App>, 'active'>) {
  const analytics = useAnalyticsHash();
  // The map app is mounted on its first visit and then kept, so it keeps its state and Mapbox isn't loaded again.
  const [mapVisited, setMapVisited] = useState(!analytics);
  if (!analytics && !mapVisited) setMapVisited(true);

  const previous = useRef(analytics);
  useEffect(() => {
    // Move focus on a change of page, not on the first load.
    if (previous.current === analytics) return;
    previous.current = analytics;
    document.querySelector<HTMLElement>(analytics ? '.analytics h1' : '.analytics-link')?.focus();
  }, [analytics]);

  useEffect(() => {
    if (!analytics) return;
    const title = document.title;
    document.title = 'Analytics – BicikeLJ';
    return () => {
      document.title = title;
    };
  }, [analytics]);

  return (
    <>
      {mapVisited && (
        // Hidden rather than removed or display:none, so the map keeps its size.
        <div className="root-map" style={analytics ? { visibility: 'hidden' } : undefined} inert={analytics}>
          <App {...props} active={!analytics} />
        </div>
      )}
      {analytics && (
        <div className="root-analytics">
          <AnalyticsPage baseUrl={props.baseUrl} mapboxToken={props.mapboxToken} />
        </div>
      )}
    </>
  );
}
