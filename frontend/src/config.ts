// Build-time settings; `vite build` refuses to run without them (see vite.config.ts).
export const MAPBOX_TOKEN: string = import.meta.env.VITE_MAPBOX_TOKEN ?? '';
export const DATA_BASE_URL: string = import.meta.env.VITE_DATA_BASE_URL ?? '';
/** The operator's GBFS station_status feed (CORS-open), read directly by the browser for live availability. */
export const LIVE_STATUS_URL: string =
  import.meta.env.VITE_LIVE_STATUS_URL || 'https://api.cyclocity.fr/contracts/ljubljana/gbfs/v3/station_status.json';
