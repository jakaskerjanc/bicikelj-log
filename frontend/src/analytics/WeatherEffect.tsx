import type { IndexDay } from './data';
import { RainChart } from './RainChart';
import { Section } from './Section';
import { TemperatureChart } from './TemperatureChart';
import type { WeatherData } from './useWeather';
import {
  comparedDays,
  temperatureTrend,
  weatherEffect,
  type ComparedDay,
  type EffectGroup,
  type TemperatureTrend,
} from './weather';

export function WeatherCredit() {
  return (
    <p className="a-credit">
      <a href="https://meteo.arso.gov.si/" target="_blank" rel="noreferrer">
        Vir: ARSO
      </a>
      , Ljubljana Bežigrad
    </p>
  );
}

export const WeatherUnavailable = () => <p className="a-foot">Weather isn&apos;t available right now.</p>;

const outOfTen = (change: number) => Math.round(10 * (1 + change));

/** The wettest group with a figure, in a sentence; nothing when rain has not cost any rides. */
function headline(groups: EffectGroup[]): string | null {
  for (const [label, kind] of [['Heavy rain', 'very rainy'], ['Rain', 'rainy']]) {
    const change = groups.find((g) => g.label === label)?.median;
    if (change != null && outOfTen(change) < 10) {
      return `On a ${kind} day, only about ${outOfTen(change)} of every 10 usual rides happen.`;
    }
  }
  return null;
}

function Rain({ groups, days }: { groups: EffectGroup[]; days: ComparedDay[] }) {
  const lead = headline(groups);
  return (
    <div>
      <h3>Rain</h3>
      {lead && <p className="a-lead">{lead}</p>}
      <ul className="a-groups">
        {groups.map((g) => {
          const rides = g.median === null ? null : outOfTen(g.median);
          return (
            <li key={g.label}>
              <span className="a-group-label">
                <b>{g.label}</b>{' '}
                <small>
                  {g.range} · {g.days} {g.days === 1 ? 'day' : 'days'}
                </small>
              </span>{' '}
              {rides === null ? (
                <span className="a-unsaid">Not enough days yet</span>
              ) : (
                <>
                  <span className="a-ten" aria-hidden="true">
                    {Array.from({ length: 10 }, (_, i) => (
                      <i key={i} className={i < rides ? 'a-ride' : undefined} />
                    ))}
                  </span>
                  <span className="a-rides">{rides} in 10</span>
                </>
              )}
            </li>
          );
        })}
      </ul>
      <p className="a-foot">
        Usual means a dry day at that time of year: the middle dry weekday within two weeks of the date.
      </p>
      {days.length > 0 && <RainChart days={days} />}
    </div>
  );
}

function Temperature({ trend: { days, line, warmNote } }: { trend: TemperatureTrend }) {
  const colderIsQuieter = line.length > 1 && line[0].pickups < 0.9 * line[line.length - 1].pickups;
  return (
    <div>
      <h3>Temperature</h3>
      {colderIsQuieter && <p className="a-lead">Colder days, fewer rides.</p>}
      {days.length ? (
        <>
          <TemperatureChart days={days} line={line} />
          <p className="a-foot">
            {line.length > 1 && 'The line joins the middle day of each temperature band. '}
            {warmNote && `${warmNote} `}
            Daylight changes with the season too, so not all of the difference is the temperature.
          </p>
        </>
      ) : (
        <p className="a-foot">Not enough days yet</p>
      )}
    </div>
  );
}

export function WeatherEffect({ index, weather }: { index: IndexDay[]; weather: WeatherData }) {
  if (weather.status === 'loading') return null;
  return (
    <Section title="Weather and usage">
      {weather.status === 'ready' ? (
        <>
          <p className="a-sub">
            Pickups from 6:00 to 22:00 on all recorded weekdays, whatever the filter above. No holidays, Christmas week
            or bridge days. This shows what happened, not proof that the weather caused it.
          </p>
          <div className="a-effects">
            <Rain groups={weatherEffect(index, weather.days)} days={comparedDays(index, weather.days)} />
            <Temperature trend={temperatureTrend(index, weather.days)} />
          </div>
          <WeatherCredit />
        </>
      ) : (
        <WeatherUnavailable />
      )}
    </Section>
  );
}
