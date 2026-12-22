// Synthetic typical/v1 data for checking the UI before the backend is deployed.
// Writes public/dev-data/v1/ (gitignored; CI never has it, so it is never deployed).
import { mkdirSync, writeFileSync } from 'node:fs';

const OUT = new URL('../public/dev-data/v1/', import.meta.url);
const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const STATIONS = 60;
const CENTER = { lat: 46.0569, lon: 14.5058 };

const round = (x, decimals) => Math.round(x * 10 ** decimals) / 10 ** decimals;
const clamp01 = (x) => Math.min(1, Math.max(0, x));

const stations = Array.from({ length: STATIONS }, (_, i) => {
  const angle = (i / STATIONS) * 6 * Math.PI; // a spiral around the centre
  const r = 0.004 + (i / STATIONS) * 0.025;
  return {
    id: String(i + 1),
    name: `TESTNA POSTAJA ŠT. ${i + 1}`,
    lat: round(CENTER.lat + r * Math.sin(angle), 5),
    lon: round(CENTER.lon + 1.4 * r * Math.cos(angle), 5),
    capacity: 15 + (i % 4) * 5,
  };
});

// A holiday two days from now, so the Sunday fallback can be checked locally.
const holiday = new Date(Date.now() + 2 * 86_400_000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Ljubljana' });

mkdirSync(OUT, { recursive: true });
writeFileSync(
  new URL('meta.json', OUT),
  JSON.stringify({
    generated_at: new Date().toISOString(),
    timezone: 'Europe/Ljubljana',
    slot_minutes: 15,
    holidays: [holiday],
    stations,
  }),
);

DAYS.forEach((day, d) => {
  const weekend = d >= 5;
  // Sunday is "thin" so the Limited data note can be checked.
  const profile = { profile: day, days_used: day === 'sun' ? 1.2 : 4.3, stations: {} };
  stations.forEach((s, i) => {
    const series = { bikes: [], docks: [], p_empty: [], p_full: [] };
    for (let slot = 0; slot < 96; slot++) {
      const h = slot / 4;
      // Residential stations (odd) empty in the morning; central ones (even) fill up.
      const commute = weekend ? 0 : Math.exp(-((h - 8) ** 2) / 2) - Math.exp(-((h - 17) ** 2) / 3);
      const direction = i % 2 ? -1 : 1;
      const fill = clamp01(0.5 + 0.5 * direction * commute + 0.1 * Math.sin(i + h / 3));
      const noData = i === STATIONS - 1 && h < 6; // one station without night data → grey
      const bikes = fill * s.capacity;
      series.bikes.push(noData ? null : round(bikes, 1));
      series.docks.push(noData ? null : round(s.capacity - bikes, 1));
      series.p_empty.push(noData ? null : round(clamp01((0.35 - fill) / 0.35), 2));
      series.p_full.push(noData ? null : round(clamp01((fill - 0.65) / 0.35), 2));
    }
    profile.stations[s.id] = series;
  });
  writeFileSync(new URL(`${day}.json`, OUT), JSON.stringify(profile));
});

// Three recorded days before today, with a two-hour collection gap on the latest one.
mkdirSync(new URL('history/', OUT), { recursive: true });
const historyDays = [3, 2, 1].map((n) =>
  new Date(Date.now() - n * 86_400_000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Ljubljana' }),
);
historyDays.forEach((date, d) => {
  const start = Date.parse(`${date}T00:00:00+01:00`) / 1000; // winter offset: close enough for fake data
  const ts = Array.from({ length: 288 }, (_, i) => start + i * 300).filter(
    (_, i) => !(d === 2 && i >= 120 && i < 144),
  );
  const columns = Object.fromEntries(
    stations.map((s, i) => {
      const bikes = ts.map((t) => Math.round(s.capacity * clamp01(0.5 + 0.55 * Math.sin((t - start) / 9000 + i + d))));
      return [s.id, { bikes, docks: bikes.map((b) => s.capacity - b) }];
    }),
  );
  writeFileSync(new URL(`history/${date}.json`, OUT), JSON.stringify({ date, ts, stations: columns }));
});
writeFileSync(new URL('history/index.json', OUT), JSON.stringify({ days: historyDays }));

// Monthly analytics files for the last 120 days: commuter peaks on weekdays, a flat midday hump on
// weekends, one partial day, one absent day, and one station that did not exist for the first 60 days.
const localDate = (ms) => new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'Europe/Ljubljana' });
const HOURS = Array.from({ length: 24 }, (_, h) => h);
const summaries = [];
for (let n = 120; n >= 1; n--) {
  if (n === 40) continue; // absent
  const date = localDate(Date.now() - n * 86_400_000);
  const weekday = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
  const weekend = weekday >= 5;
  const partial = n === 10;
  const covered = (h) => !partial || h < 13;
  const bump = (h, at, width) => Math.exp(-((h - at) ** 2) / width);
  const demand = (h) => (weekend ? 1.6 * bump(h, 13, 18) : 2.5 * bump(h, 8, 2) + 3 * bump(h, 16.5, 4) + 0.3 * bump(h, 12, 30));
  const flow = (h) => (weekend ? 0 : bump(h, 8, 2) - bump(h, 16.5, 3));
  const rows = stations.map((s, i) => {
    if (i === STATIONS - 1 && n > 60) return null;
    const busy = (0.3 + 1.7 * ((i * 37) % STATIONS) / STATIONS) * (1 + 0.15 * Math.sin(n + i));
    const direction = i % 2 ? -1 : 1;
    const pickups = HOURS.map((h) => (covered(h) ? Math.round(busy * demand(h) * (1 - 0.4 * direction * flow(h))) : 0));
    const returns = HOURS.map((h) => (covered(h) ? Math.round(busy * demand(h) * (1 + 0.4 * direction * flow(h))) : 0));
    const polls = partial ? 84 : 192;
    return {
      pickups,
      returns,
      added: (i + n) % 29 === 0 ? 9 : 0,
      removed: (i + n) % 31 === 0 ? 10 : 0,
      steps: partial ? 156 : 287,
      polls,
      empty: Math.round(polls * clamp01(0.3 * Math.sin(i * 1.7) - 0.05)),
      full: Math.round(polls * clamp01(0.3 * Math.cos(i * 2.3) - 0.05)),
    };
  });
  summaries.push({
    date,
    day_type: date === holiday ? 'holiday' : DAYS[weekday],
    reduced: false,
    intervals: partial ? 156 : 287,
    minutes: HOURS.map((h) => (covered(h) ? 60 : 0)),
    rows,
  });
}

mkdirSync(new URL('analytics/', OUT), { recursive: true });
const months = [...new Set(summaries.map((d) => d.date.slice(0, 7)))];
const COLUMNS = ['pickups', 'returns', 'added', 'removed', 'steps', 'polls', 'empty', 'full'];
for (const month of months) {
  const days = summaries
    .filter((d) => d.date.startsWith(month))
    .map(({ rows, ...day }) => ({ ...day, ...Object.fromEntries(COLUMNS.map((c) => [c, rows.map((r) => r?.[c] ?? null)])) }));
  writeFileSync(new URL(`analytics/${month}.json`, OUT), JSON.stringify({ month, stations: stations.map((s) => s.id), days }));
}
const sum = (values) => values.reduce((a, b) => a + b, 0);
writeFileSync(
  new URL('analytics/index.json', OUT),
  JSON.stringify({
    first: summaries[0].date,
    last: summaries.at(-1).date,
    months,
    days: summaries.map((d) => ({
      date: d.date,
      day_type: d.day_type,
      reduced: d.reduced,
      minutes: sum(d.minutes),
      daytime_pickups: sum(d.rows.map((r) => (r ? sum(r.pickups.slice(6, 22)) : 0))),
    })),
  }),
);

// Daytime weather, ending two days before the bike data as ARSO runs late.
mkdirSync(new URL('weather/', OUT), { recursive: true });
writeFileSync(
  new URL('weather/daily.json', OUT),
  JSON.stringify({
    source: 'ARSO',
    station: 'Ljubljana Bežigrad',
    days: summaries.slice(0, -2).map((d, i) => ({
      date: d.date,
      rain: i % 9 === 4 ? 12.5 : i % 7 === 3 ? 4.2 : i % 11 === 5 ? 0.8 : 0,
      temp: round(18 - i / 8 + 3 * Math.sin(i / 3), 1),
    })),
  }),
);

console.log(`wrote ${DAYS.length + 1} files to ${OUT.pathname}`);
