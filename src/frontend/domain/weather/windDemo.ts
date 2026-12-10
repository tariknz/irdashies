import { useEffect, useState } from 'react';
import { useThrottledWeather, type WeatherData } from '@irdashies/context';
import { msFromSpeed } from '@irdashies/utils/units';

export interface WindDemoData {
  speedMs: number;
  direction: number;
}

const WIND_DEMO_VALUES = [
  { speed: 2, direction: 0 },
  { speed: 8, direction: Math.PI * 0.25 },
  { speed: 20, direction: Math.PI * 0.75 },
  { speed: 35, direction: Math.PI * 1.25 },
  { speed: 44, direction: Math.PI * 1.75 },
];

export const WIND_DEMO_INTERVAL_MS = 1500;

export const getDemoWindData = (
  index: number,
  metric: boolean
): WindDemoData => {
  const demoValue = WIND_DEMO_VALUES[index % WIND_DEMO_VALUES.length];
  return {
    speedMs: msFromSpeed(demoValue.speed, metric ? 'km/h' : 'mph'),
    direction: demoValue.direction,
  };
};

export const useDemoWindWeather = (metric: boolean): WeatherData => {
  const weather = useThrottledWeather.live();
  const [index, setIndex] = useState(0);

  useEffect(() => {
    const timer = setInterval(
      () => setIndex((current) => current + 1),
      WIND_DEMO_INTERVAL_MS
    );
    return () => clearInterval(timer);
  }, []);

  const wind = getDemoWindData(index, metric);
  return {
    ...weather,
    windVelocity: wind.speedMs,
    windDirection: wind.direction,
    windYaw: 0,
  };
};
