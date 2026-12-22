import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { BASE_URL, FAIL, mockFetch, NOT_FOUND, type Routes } from '../test/fixtures';
import { setViewport } from '../test/viewport';
import { AnalyticsPage } from './AnalyticsPage';
import type { AnalyticsDay } from './data';
import { analyticsRoutes, makeDays, stationDay } from './testData';

/** How many maps were made: each one is a billed Mapbox load. */
let netMaps = 0;
vi.mock('./NetMap', () => ({
  NetMap: () => {
    useEffect(() => void (netMaps += 1), []);
    return null;
  },
}));

const at = (hour: number, n: number) => Array.from({ length: 24 }, (_, h) => (h === hour ? n : 0));
/** A day with one station and `n` pickups at 8:00. */
const dayOf = (day: AnalyticsDay, n: number, id = '1') => ({ ...day, stations: { [id]: stationDay({ pickups: at(8, n) }) } });
const partial = (day: AnalyticsDay) => ({ ...day, minutes: day.minutes.map((m, h) => (h < 3 ? m : 0)) });
const DAYS = makeDays('2026-09-11', '2026-12-21').map((d) => dayOf(d, d.dayType === 'sat' || d.dayType === 'sun' ? 1000 : 2000));
const withDay = (date: string, change: (d: AnalyticsDay) => AnalyticsDay) => DAYS.map((d) => (d.date === date ? change(d) : d));

async function renderPage(routes: Routes = analyticsRoutes(DAYS)) {
  const fetchFn = mockFetch(routes);
  render(<AnalyticsPage baseUrl={BASE_URL} mapboxToken="pk.test" />);
  await waitFor(() => expect(screen.queryByRole('status', { name: 'Loading analytics' })).toBeNull());
  return fetchFn;
}

const section = (name: string) => screen.getByRole('region', { name });
const totals = () => section('Totals').textContent;
const pressed = () =>
  ['Period', 'Days'].flatMap((name) =>
    within(screen.getByRole('group', { name })).queryAllByRole('button', { pressed: true }).map((b) => b.textContent),
  );
const counted = () => screen.getByText(/^\d+ days?, /).textContent;


describe('AnalyticsPage', () => {
  it('shows every section with its fixed copy', async () => {
    await renderPage();
    expect(screen.getByRole('main', { name: 'Analytics' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Analytics' })).toHaveAttribute('tabindex', '-1');
    for (const name of ['Totals', 'Pickups over time', 'Pickups by hour', 'Stations', 'Where bikes go', 'How this is measured']) {
      expect(section(name)).toBeInTheDocument();
    }
    expect(section('Totals')).toHaveTextContent(
      'Counts are read every 5 minutes, so a bike taken and another returned in between cancel out. Real use is higher.',
    );
    expect(section('Stations')).toHaveTextContent(
      'Between 6:00 and 22:00. A closed station or a faulty sensor can also look empty or full.',
    );
    expect(section('How this is measured')).toHaveTextContent(
      'Likely restocking is a guess: 8 or more bikes appearing or leaving within about 15 minutes. It is left out of pickups and returns. A large group can be mistaken for a van, and small deliveries are missed.',
    );
  });

  it('says what is counted', async () => {
    await renderPage(analyticsRoutes(withDay('2026-12-01', partial)));
    expect(counted()).toBe('27 days, 24 Nov 2026 to 21 Dec 2026. 1 partial day left out.');
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-21' } });
    expect(counted()).toBe('1 day, 21 Dec 2026 to 21 Dec 2026.');
  });

  it('starts on four weeks and all days, and follows the filters', async () => {
    const user = userEvent.setup();
    await renderPage();
    expect(pressed()).toEqual(['4 weeks', 'All days']);
    expect(totals()).toContain('1,714'); // 20 weekdays at 2,000 and 8 weekend days at 1,000
    expect(within(section('Pickups by hour')).getAllByTestId('hour-line')).toHaveLength(2);

    await user.click(screen.getByRole('button', { name: 'Weekdays' }));
    expect(totals()).toContain('2,000');
    expect(within(section('Pickups by hour')).getAllByTestId('hour-line')).toHaveLength(1);

    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-02' } });
    expect(pressed()).toEqual(['Weekdays']);
  });

  it('leaves a half-typed date alone, and clamps it on leaving the field', async () => {
    await renderPage();
    const from = screen.getByLabelText('From') as HTMLInputElement;
    // what a browser reports after the first digit of a year typed by hand
    fireEvent.change(from, { target: { value: '0002-11-24' } });
    expect(from.value).toBe('0002-11-24');
    expect(counted()).toContain('24 Nov 2026 to 21 Dec 2026');

    fireEvent.change(from, { target: { value: '2026-12-02' } });
    expect(counted()).toContain('2 Dec 2026 to 21 Dec 2026');

    fireEvent.change(from, { target: { value: '2020-01-01' } });
    fireEvent.blur(from);
    await waitFor(() => expect(from.value).toBe('2026-09-11'));
  });

  it('limits the date fields to the published days', async () => {
    await renderPage();
    for (const label of ['From', 'To']) {
      expect(screen.getByLabelText(label)).toHaveAttribute('min', '2026-09-11');
      expect(screen.getByLabelText(label)).toHaveAttribute('max', '2026-12-21');
    }
  });

  it('says when analytics are not published yet', async () => {
    await renderPage({ ...analyticsRoutes(DAYS), 'index.json': NOT_FOUND });
    expect(screen.getByText("Analytics isn't available yet.")).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Map' })).toHaveAttribute('href', '#');
  });

  it('recovers from a failed load with Retry', async () => {
    const user = userEvent.setup();
    const routes = { ...analyticsRoutes(DAYS), 'index.json': FAIL as unknown };
    const index = analyticsRoutes(DAYS)['index.json'];
    await renderPage(routes);
    expect(screen.getByText("Couldn't load analytics.")).toBeInTheDocument();
    routes['index.json'] = index;
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('region', { name: 'Totals' })).toBeInTheDocument();
  });

  it('shows a message instead of zeros without a complete day', async () => {
    await renderPage(analyticsRoutes(withDay('2026-12-21', partial)));
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-21' } });
    expect(screen.getByText('No complete days in this selection.')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Totals' })).toBeNull();
    expect(screen.getByRole('button', { name: 'All' })).toBeEnabled();
    expect(document.body.textContent).not.toMatch(/NaN|Infinity/);
  });

  it('names each day bar', async () => {
    const days = withDay('2026-12-21', (d) => dayOf(d, 1996)).map((d) => (d.date === '2026-12-19' ? partial(dayOf(d, 40)) : d));
    await renderPage(analyticsRoutes(days.filter((d) => d.date !== '2026-12-18')));
    const chart = within(section('Pickups over time'));
    expect(chart.getByRole('button', { name: 'Mon 21 Dec: 1,996 pickups' })).toBeInTheDocument();
    expect(chart.getByRole('button', { name: 'Sat 19 Dec: 40 pickups, partial data' })).toBeInTheDocument();
    expect(chart.getByRole('button', { name: 'Fri 18 Dec: no data' })).toBeInTheDocument();
  });

  it('does not call a filtered-out day missing', async () => {
    const user = userEvent.setup();
    await renderPage();
    await user.click(screen.getByRole('button', { name: 'Weekdays' }));
    expect(screen.getByRole('button', { name: 'Sat 19 Dec: not in this filter' })).toBeInTheDocument();
  });

  it('names weekly bars once the range is long', async () => {
    const user = userEvent.setup();
    const days = DAYS.map((d) => (d.date >= '2026-12-14' && d.date <= '2026-12-20' ? dayOf(d, 1850) : d));
    await renderPage(analyticsRoutes(days));
    await user.click(screen.getByRole('button', { name: 'All' }));
    expect(await screen.findByRole('button', { name: 'Week of 14 Dec: 1,850 pickups a day' })).toBeInTheDocument();
  });

  it('names a station that meta.json lacks by its id', async () => {
    await renderPage(analyticsRoutes(DAYS.map((d) => dayOf(d, 5, '99'))));
    expect(within(section('Stations')).getAllByText('Station 99').length).toBeGreaterThan(0);
  });
});


describe('AnalyticsPage weather', () => {
  const wet = new Set(['2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22', '2026-10-23', '2026-11-16', '2026-11-17']);
  const weatherDays = (to: string) =>
    DAYS.filter((d) => d.date <= to).map((d) => ({
      date: d.date,
      rain: wet.has(d.date) ? (d.date < '2026-11-01' ? 3.4 : 12) : 0,
      temp: 8,
    }));
  const routes = (to = '2026-12-21'): Routes => ({
    ...analyticsRoutes(DAYS),
    'daily.json': { source: 'ARSO', days: weatherDays(to) },
  });
  const rows = () => within(section('Weather and usage')).getAllByRole('listitem').map((li) => li.textContent ?? '');
  const row = (label: string) => rows().find((t) => t.startsWith(label))!;

  it('shows each kind of day out of ten usual rides, the notes and the credit', async () => {
    await renderPage(routes());
    const weather = section('Weather and usage');
    expect(row('Rain')).toMatch(/2–10 mm · 5 days.*\d+ in 10/);
    expect(row('Heavy rain')).toContain('10 mm or more · 2 days');
    expect(row('Heavy rain')).toContain('Not enough days yet');
    expect(row('Heavy rain')).not.toMatch(/\d in 10/);
    expect(weather).toHaveTextContent(
      'Usual means a dry day at that time of year: the middle dry weekday within two weeks of the date.',
    );
    expect(weather).toHaveTextContent('This shows what happened, not proof that the weather caused it.');
    const credit = within(weather).getByRole('link', { name: 'Vir: ARSO' });
    expect(credit).toHaveAttribute('href', 'https://meteo.arso.gov.si/');
    expect(weather).toHaveTextContent('Ljubljana Bežigrad');
  });

  it('plots every compared day against its rain', async () => {
    await renderPage(routes());
    const weather = within(section('Weather and usage'));
    const chart = within(weather.getByRole('group', { name: 'Weekdays by rain' }));
    expect(
      chart.getByRole('button', { name: /^Mon 19 Oct: 3\.4 mm, [\d,]+ pickups\. A dry day then had [\d,]+\./ }),
    ).toBeInTheDocument();
    // A day's figures are written out only beside its dot.
    expect(section('Weather and usage')).not.toHaveTextContent('Mon 19 Oct');
    act(() => chart.getByRole('button', { name: /^Mon 19 Oct/ }).focus());
    expect(weather.getByTestId('chart-tip')).toHaveTextContent(/Mon 19 Oct3\.4 mm · [\d,]+ pickups/);
  });

  it('plots dry weekdays against temperature, one day at a time', async () => {
    await renderPage(routes());
    const weather = within(section('Weather and usage'));
    const days = within(weather.getByRole('group', { name: 'Dry weekdays by temperature' })).getAllByRole('button');
    expect(days.length).toBeGreaterThan(20);
    expect(days[0]).toHaveAccessibleName(/: 8 °C, [\d,]+ pickups/);
    expect(section('Weather and usage')).toHaveTextContent('Mean daytime temperature, °C');
  });

  it('ignores the page filter', async () => {
    const user = userEvent.setup();
    await renderPage(routes());
    const before = section('Weather and usage').textContent;
    await user.click(screen.getByRole('button', { name: 'Weekends & holidays' }));
    expect(section('Weather and usage').textContent).toBe(before);
  });

  it('adds the weather to the trend', async () => {
    await renderPage(routes('2026-12-19'));
    const trend = section('Pickups over time');
    expect(trend).toHaveTextContent('Rain and temperature from 6:00 to 22:00.');
    expect(trend).toHaveTextContent('Weather is known up to 19 Dec 2026.');
    expect(within(trend).getByRole('link', { name: 'Vir: ARSO' })).toBeInTheDocument();
    fireEvent.click(within(trend).getByRole('button', { name: /^Fri 18 Dec/ }));
    expect(trend).toHaveTextContent('0.0 mm rain, 8 °C');
    fireEvent.click(within(trend).getByRole('button', { name: /^Mon 21 Dec/ }));
    expect(trend).toHaveTextContent('weather unknown');
  });

  it('does not mention the end of the weather when it covers the range', async () => {
    await renderPage(routes());
    expect(screen.queryByText(/Weather is known up to/)).toBeNull();
  });

  it.each([['fails', FAIL], ['is missing', NOT_FOUND]])('keeps the rest when the weather file %s', async (_, answer) => {
    await renderPage({ ...analyticsRoutes(DAYS), 'daily.json': answer });
    expect((await screen.findAllByText("Weather isn't available right now.")).length).toBeGreaterThan(0);
    for (const name of ['Totals', 'Pickups over time', 'Stations', 'Where bikes go']) expect(section(name)).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Gaining bikes' })).toBeInTheDocument();
  });
});

/** Holds back one month file until released, then serves or fails it. */
function holdMonth(fetchFn: ReturnType<typeof mockFetch>, file: string) {
  const serve = fetchFn.getMockImplementation()!;
  let release!: (ok: boolean) => void;
  const gate = new Promise<boolean>((resolve) => (release = resolve));
  fetchFn.mockImplementation(async (input) => {
    if (String(input).endsWith(file) && !(await gate)) {
      fetchFn.mockImplementation(serve);
      return new Response('error', { status: 500 });
    }
    return serve(input);
  });
  return release;
}

describe('AnalyticsPage while the range changes', () => {
  it('keeps the figures and the choices while another month loads', async () => {
    const user = userEvent.setup();
    netMaps = 0;
    const release = holdMonth(await renderPage(), '2026-09.json');
    await user.click(screen.getByRole('button', { name: 'Afternoon' }));
    await user.click(screen.getByRole('button', { name: 'All' }));

    expect(screen.getByRole('status', { name: 'Loading analytics' })).toBeInTheDocument();
    expect(section('Totals')).toBeInTheDocument();
    expect(counted()).toContain('24 Nov 2026 to 21 Dec 2026'); // what the figures on screen still cover

    release(true);
    await waitFor(() => expect(counted()).toContain('11 Sep 2026 to 21 Dec 2026'));
    expect(screen.queryByRole('status', { name: 'Loading analytics' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Afternoon' })).toHaveAttribute('aria-pressed', 'true');
    expect(netMaps).toBe(1);
  });

  it('shows no figures when that month fails, and keeps the map for the retry', async () => {
    const user = userEvent.setup();
    netMaps = 0;
    const release = holdMonth(await renderPage(), '2026-09.json');
    await user.click(screen.getByRole('button', { name: 'All' }));
    release(false);
    expect(await screen.findByText("Couldn't load analytics.")).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Totals' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(counted()).toContain('11 Sep 2026'));
    expect(section('Totals')).toBeInTheDocument();
    expect(netMaps).toBe(1);
  });

  it('keeps the map through a selection without a complete day', async () => {
    netMaps = 0;
    await renderPage(analyticsRoutes(withDay('2026-12-21', partial)));
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-21' } });
    expect(screen.queryByRole('region', { name: 'Totals' })).toBeNull();
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-01' } });
    expect(section('Totals')).toBeInTheDocument();
    expect(netMaps).toBe(1);
  });
});

describe('AnalyticsPage charts', () => {
  const chartButtons = (name: string) => within(section(name)).getAllByRole('button');
  const stops = (name: string) => chartButtons(name).filter((b) => b.getAttribute('tabindex') === '0');

  it('gives each chart one tab stop and moves inside it with the arrow keys', async () => {
    const user = userEvent.setup();
    await renderPage();
    expect(stops('Pickups by hour')).toHaveLength(1);
    expect(stops('Pickups over time')).toHaveLength(1);
    act(() => stops('Pickups over time')[0].focus());
    const focused = () => document.activeElement?.getAttribute('aria-label');

    await user.keyboard('{ArrowLeft}');
    expect(focused()).toBe('Sun 20 Dec: 1,000 pickups');
    expect(stops('Pickups over time')).toEqual([document.activeElement]);
    await user.keyboard('{Home}');
    expect(focused()).toBe('Tue 24 Nov: 2,000 pickups');
    await user.keyboard('{ArrowLeft}');
    expect(focused()).toBe('Tue 24 Nov: 2,000 pickups');
    await user.keyboard('{End}{ArrowRight}');
    expect(focused()).toBe('Mon 21 Dec: 2,000 pickups');

    await user.tab();
    expect(chartButtons('Pickups over time')).not.toContain(document.activeElement);
  });

  it('keeps the picked day when the range changes', async () => {
    await renderPage();
    fireEvent.click(within(section('Pickups over time')).getByRole('button', { name: /^Fri 18 Dec/ }));
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-02' } });
    expect(section('Pickups over time')).toHaveTextContent('Fri 18 Dec: 2,000 pickups');
    expect(stops('Pickups over time')[0]).toHaveAccessibleName('Fri 18 Dec: 2,000 pickups');
  });

  it('starts on the newest day whose weather is known', async () => {
    const weather = DAYS.filter((d) => d.date <= '2026-12-19').map((d) => ({ date: d.date, rain: 0, temp: 8 }));
    await renderPage({ ...analyticsRoutes(DAYS), 'daily.json': { source: 'ARSO', days: weather } });
    await waitFor(() => expect(stops('Pickups over time')[0]).toHaveAccessibleName('Sat 19 Dec: 1,000 pickups'));
  });
});

describe('AnalyticsPage filters on a phone', () => {
  it('keeps the date fields behind a button until a custom range needs them', async () => {
    const user = userEvent.setup();
    setViewport('mobile');
    await renderPage();
    const dates = () => screen.getByRole('button', { name: 'Dates' });
    expect(screen.queryByLabelText('From')).toBeNull();
    expect(dates()).toHaveAttribute('aria-expanded', 'false');

    await user.click(dates());
    expect(dates()).toHaveAttribute('aria-expanded', 'true');
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-02' } });
    await user.click(screen.getByRole('button', { name: 'Weekdays' }));
    expect(screen.getByLabelText('From')).toHaveValue('2026-12-02');

    await user.click(dates());
    expect(screen.queryByLabelText('From')).toBeNull();
    expect(counted()).toContain('2 Dec 2026');
  });
});
