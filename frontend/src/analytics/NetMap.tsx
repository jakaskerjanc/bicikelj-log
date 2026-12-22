// One circle per station: area by the size of its net change, colour by direction.

import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import type { FeatureCollection, Point } from 'geojson';
import { useEffect, useRef, useState } from 'react';
import { titleCase } from '../data/stations';
import type { Station } from '../data/types';
import { formatNet, GAIN, LOSS } from './format';

export interface NetItem {
  station: Station;
  net: number;
}

/** Bikes a day under which a station counts as unchanged. */
export const NET_NEUTRAL = 0.5;
const NEUTRAL = '#7b8a8f';
const MIN_RADIUS = 4;
const MAX_RADIUS = 20;
const SOURCE = 'net';
const LJUBLJANA: [number, number] = [14.5058, 46.0569];

export function netColor(net: number): string {
  return net >= NET_NEUTRAL ? GAIN : net <= -NET_NEUTRAL ? LOSS : NEUTRAL;
}

type Properties = { id: string; label: string; color: string; radius: number };

function geoJson(items: NetItem[]): FeatureCollection<Point, Properties> {
  const max = Math.max(NET_NEUTRAL, ...items.map((i) => Math.abs(i.net)));
  return {
    type: 'FeatureCollection',
    // Largest first, so smaller circles are drawn on top.
    features: [...items]
      .sort((a, b) => Math.abs(b.net) - Math.abs(a.net))
      .map(({ station, net }) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [station.lon, station.lat] },
        properties: {
          id: station.id,
          label: `${titleCase(station.name)}: ${formatNet(net)} bikes a day`,
          color: netColor(net),
          radius: Math.max(MIN_RADIUS, MAX_RADIUS * Math.sqrt(Math.abs(net) / max)),
        },
      })),
  };
}

export function NetMap({ token, items }: { token: string; items: NetItem[] }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const fittedRef = useRef(false);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!containerRef.current) return;
    let map: mapboxgl.Map;
    mapboxgl.accessToken = token;
    try {
      map = new mapboxgl.Map({
        container: containerRef.current,
        style: 'mapbox://styles/mapbox/light-v11',
        center: LJUBLJANA,
        zoom: 11.5,
        // The page scrolls past the map with one finger or a plain wheel.
        cooperativeGestures: true,
      });
    } catch {
      setFailed(true); // e.g. no WebGL
      return;
    }
    mapRef.current = map;
    // A wheel needs Ctrl here, so a mouse gets buttons too.
    map.addControl(new mapboxgl.NavigationControl({ showCompass: false }), 'top-right');
    // Its own class: the station popup's styles would give a one-line label a wide, unpadded box.
    const popup = new mapboxgl.Popup({ closeButton: false, closeOnClick: true, className: 'a-popup', offset: 8 });
    const show = (e: mapboxgl.MapMouseEvent) => {
      const label = e.features?.[0]?.properties?.label;
      if (label) popup.setLngLat(e.lngLat).setText(String(label)).addTo(map);
    };
    map.on('load', () => setLoaded(true));
    map.on('error', (e) => {
      if ((e.error as { status?: number } | undefined)?.status === 401) setFailed(true); // token rejected
    });
    map.on('mousemove', SOURCE, show);
    map.on('mouseleave', SOURCE, () => popup.remove());
    map.on('click', SOURCE, show);
    return () => {
      mapRef.current = null;
      fittedRef.current = false;
      setLoaded(false);
      map.remove();
    };
  }, [token]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loaded) return;
    const data = geoJson(items);
    const source = map.getSource(SOURCE) as mapboxgl.GeoJSONSource | undefined;
    if (source) source.setData(data);
    else {
      map.addSource(SOURCE, { type: 'geojson', data });
      map.addLayer({
        id: SOURCE,
        type: 'circle',
        source: SOURCE,
        paint: {
          'circle-color': ['get', 'color'],
          'circle-radius': ['get', 'radius'],
          'circle-opacity': 0.8,
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 1.5,
        },
      });
    }
    if (!fittedRef.current && items.length > 0) {
      fittedRef.current = true;
      const lons = items.map((i) => i.station.lon);
      const lats = items.map((i) => i.station.lat);
      map.fitBounds(
        [
          [Math.min(...lons), Math.min(...lats)],
          [Math.max(...lons), Math.max(...lats)],
        ],
        { padding: 32, duration: 0, maxZoom: 14 },
      );
    }
  }, [items, loaded]);

  if (failed) return <p className="a-message">Couldn&apos;t load the map.</p>;
  return (
    <>
      <div className="a-map" ref={containerRef} />
      <ul className="a-legend">
        {[
          [GAIN, 'Gaining bikes (+)'],
          [LOSS, 'Losing bikes (−)'],
          [NEUTRAL, 'Little change'],
        ].map(([color, label]) => (
          <li key={label}>
            <span className="a-swatch a-swatch-round" style={{ background: color }} />
            {label}
          </li>
        ))}
        <li>Larger circle, larger change</li>
      </ul>
    </>
  );
}
