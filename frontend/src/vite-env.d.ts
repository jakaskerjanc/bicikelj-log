/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_MAPBOX_TOKEN?: string;
  readonly VITE_DATA_BASE_URL?: string;
  readonly VITE_LIVE_STATUS_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
