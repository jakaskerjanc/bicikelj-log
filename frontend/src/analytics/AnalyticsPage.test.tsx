import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { BASE_URL, FAIL, mockFetch, NOT_FOUND, type Routes } from '../test/fixtures';
import { AnalyticsPage } from './AnalyticsPage';
import type { AnalyticsDay } from './data';
import { analyticsRoutes, makeDays, stationDay } from './testData';

vi.mock('./NetMap', () => ({ NetMap: () => null }));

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

  it('shows each group with its days, the note and the credit', async () => {
    await renderPage(routes());
    const weather = section('Weather and usage');
    expect(row('2–10 mm')).toMatch(/5 days.*few days/);
    expect(row('2–10 mm')).toContain('%');
    expect(row('10 mm or more')).toContain('2 days');
    expect(row('10 mm or more')).toContain('too few to say');
    expect(row('10 mm or more')).not.toContain('%');
    expect(weather).toHaveTextContent(
      'All recorded weekdays, whatever the filter above, without holidays, Christmas week and bridge days. Each day is compared with dry weekdays within two weeks of it. This shows what happened on such days, not proof that the weather caused it.',
    );
    const credit = within(weather).getByRole('link', { name: 'Vir: ARSO' });
    expect(credit).toHaveAttribute('href', 'https://meteo.arso.gov.si/');
    expect(weather).toHaveTextContent('Ljubljana Bežigrad');
  });

  it('ignores the page filter', async () => {
    const user = userEvent.setup();
    await renderPage(routes());
    const before = rows();
    await user.click(screen.getByRole('button', { name: 'Weekends & holidays' }));
    expect(rows()).toEqual(before);
  });

  it('adds the weather to the trend', async () => {
    await renderPage(routes('2026-12-19'));
    const trend = section('Pickups over time');
    expect(trend).toHaveTextContent('Rain and temperature from 6:00 to 22:00.');
    expect(trend).toHaveTextContent('Weather is known up to 19 Dec 2026.');
    expect(within(trend).getByRole('link', { name: 'Vir: ARSO' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Fri 18 Dec/ }));
    expect(trend).toHaveTextContent('0.0 mm rain, 8 °C');
    fireEvent.click(screen.getByRole('button', { name: /^Mon 21 Dec/ }));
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
