import type { IndexDay } from './data';
import { Section } from './Section';
import type { WeatherData } from './useWeather';
import { weatherEffect, type EffectGroup } from './weather';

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

const percent = (x: number) => {
  const n = Math.round(x * 100);
  return `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)}`;
};

/** Changes are drawn on a scale of ±60 % around the middle line. */
const SCALE = 0.6;

function Groups({ title, groups }: { title: string; groups: EffectGroup[] }) {
  return (
    <div>
      <h3>{title}</h3>
      <ul className="a-groups">
        {groups.map((g) => {
          const width = g.median === null ? 0 : (Math.min(Math.abs(g.median), SCALE) / SCALE) * 50;
          return (
            <li key={g.label}>
              <span className="a-group-label">{g.label}</span>{' '}
              {g.median === null ? <span className="a-unsaid">too few to say</span> : <b>{percent(g.median)} %</b>}
              {/* No median, no track: an empty one would read as no change. */}
              <span className={g.median === null ? 'a-zero a-zero-none' : 'a-zero'} aria-hidden="true">
                {g.median !== null && <span style={{ width: `${width}%`, left: `${g.median < 0 ? 50 - width : 50}%` }} />}
              </span>
              <small>
                {g.days} {g.days === 1 ? 'day' : 'days'}
                {g.middle && `, middle half ${percent(g.middle[0])} to ${percent(g.middle[1])} %`}
                {g.fewDays && ', few days'}
              </small>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function WeatherEffect({ index, weather }: { index: IndexDay[]; weather: WeatherData }) {
  if (weather.status === 'loading') return null;
  const effect = weather.status === 'ready' ? weatherEffect(index, weather.days) : null;
  return (
    <Section title="Weather and usage">
      {effect ? (
        <>
          <p className="a-sub">
            All recorded weekdays, whatever the filter above, without holidays, Christmas week and bridge days. Each day is
            compared with dry weekdays within two weeks of it. This shows what happened on such days, not proof that the
            weather caused it.
          </p>
          <div className="a-effects">
            <Groups title="Daytime rain" groups={effect.rain} />
            <Groups title="Temperature, dry days" groups={effect.temp} />
          </div>
          <WeatherCredit />
        </>
      ) : (
        <WeatherUnavailable />
      )}
    </Section>
  );
}
