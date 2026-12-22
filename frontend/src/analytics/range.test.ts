import { describe, expect, it } from 'vitest';
import type { AnalyticsIndex } from './data';
import { activePreset, isOff, monthsIn, presetRange, selectDays, withFrom, withTo } from './range';
import { makeDay } from './testData';

const INDEX: AnalyticsIndex = {
  first: '2026-09-11',
  last: '2026-12-21',
  months: ['2026-09', '2026-10', '2026-11', '2026-12'],
  days: [],
};

describe('presets', () => {
  it('end on the last published day and never start before the first', () => {
    expect(presetRange('4w', INDEX)).toEqual({ from: '2026-11-24', to: '2026-12-21' });
    expect(presetRange('3m', INDEX)).toEqual({ from: '2026-09-22', to: '2026-12-21' });
    expect(presetRange('all', INDEX)).toEqual({ from: '2026-09-11', to: '2026-12-21' });
    expect(presetRange('4w', { ...INDEX, first: '2026-12-10' }).from).toBe('2026-12-10');
  });

  it('name the shorter of two that give the same range', () => {
    expect(activePreset(presetRange('3m', INDEX), INDEX)).toBe('3m');
    const short = { ...INDEX, first: '2026-12-10' };
    expect(activePreset(presetRange('all', short), short)).toBe('4w');
    expect(activePreset({ from: '2026-10-01', to: '2026-10-02' }, INDEX)).toBeNull();
  });
});

describe('date fields', () => {
  it('load the months of the range', () => {
    expect(monthsIn({ from: '2026-11-24', to: '2026-12-21' }, INDEX)).toEqual(['2026-11', '2026-12']);
  });

  it('move the other end along', () => {
    expect(withFrom({ from: '2026-10-01', to: '2026-10-05' }, '2026-10-09', INDEX)).toEqual({ from: '2026-10-09', to: '2026-10-09' });
    expect(withTo({ from: '2026-10-05', to: '2026-10-09' }, '2026-10-01', INDEX)).toEqual({ from: '2026-10-01', to: '2026-10-01' });
  });

  it('stay within the published days, and ignore a cleared field', () => {
    const range = { from: '2026-10-01', to: '2026-10-05' };
    expect(withFrom(range, '2020-01-01', INDEX).from).toBe('2026-09-11');
    expect(withTo(range, '2030-01-01', INDEX).to).toBe('2026-12-21');
    expect(withFrom(range, '', INDEX)).toEqual(range);
    expect(withTo(range, '', INDEX)).toEqual(range);
  });
});

describe('selectDays', () => {
  const days = [
    makeDay('2026-10-30', 'fri'),
    makeDay('2026-10-31', 'sat'),
    makeDay('2026-11-04', 'holiday'),
    makeDay('2026-11-05', 'thu'),
  ];
  const range = { from: '2026-10-31', to: '2026-11-05' };
  const dates = (filter: 'all' | 'weekday' | 'off') => selectDays(days, range, filter).map((d) => d.date);

  it('counts holidays with the weekend', () => {
    expect(dates('all')).toEqual(['2026-10-31', '2026-11-04', '2026-11-05']);
    expect(dates('off')).toEqual(['2026-10-31', '2026-11-04']);
    expect(dates('weekday')).toEqual(['2026-11-05']);
    expect(isOff(makeDay('2026-11-01', 'sun'))).toBe(true);
  });
});
