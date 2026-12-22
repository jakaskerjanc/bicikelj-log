import { useEffect, useState } from 'react';
import { fetchWeather, type WeatherDay } from './weather';

export interface WeatherData {
  status: 'loading' | 'ready' | 'unavailable';
  days: WeatherDay[];
}

const LOADING: WeatherData = { status: 'loading', days: [] };

/** The daily weather file. Optional: a failure only hides the weather. */
export function useWeather(baseUrl: string): WeatherData {
  const [data, setData] = useState<WeatherData>(LOADING);
  useEffect(() => {
    let current = true;
    fetchWeather(baseUrl).then(
      (days) => current && setData(days.length ? { status: 'ready', days } : { status: 'unavailable', days }),
      () => current && setData({ status: 'unavailable', days: [] }),
    );
    return () => {
      current = false;
    };
  }, [baseUrl]);
  return data;
}
