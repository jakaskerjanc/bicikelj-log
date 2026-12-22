import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Root } from './Root';
import { DATA_BASE_URL, MAPBOX_TOKEN } from './config';
import { nowInLjubljana } from './data/slots';
import './styles.css';

const now = new Date();
const ljubljana = nowInLjubljana(now);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root baseUrl={DATA_BASE_URL} mapboxToken={MAPBOX_TOKEN} initialDay={ljubljana.day} initialSlot={ljubljana.slot} now={now} />
  </StrictMode>,
);
