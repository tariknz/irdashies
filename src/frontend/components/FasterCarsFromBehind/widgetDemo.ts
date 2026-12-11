import { useCallback } from 'react';
import { useDemoFrame } from '@irdashies/frontend/widgetDemo/demoFrame';
import {
  defineWidgetDemo,
  demoValue,
} from '@irdashies/frontend/widgetDemo/demoable';
import { useCarBehind } from './hooks/useCarBehind';
import { useFasterCarsSettings } from './hooks/useFasterCarsSettings';

type CarBehind = ReturnType<typeof useCarBehind>[number];

type DemoDriver = Omit<
  CarBehind,
  'lmuRating' | 'isAI' | 'distance' | 'percent'
> & { phase: number };

const CLOSEST_GAP_SEC = 0.2;
const MIN_RANGE_SEC = 0.25;
const CATCH_UP_PERIOD_SEC = 20;

const DEMO_DRIVERS: readonly DemoDriver[] = [
  {
    carIdx: 1001,
    name: 'Tarik Alani',
    license: 'A 2.49',
    rating: 1281,
    phase: 0.15,
    classColor: 0xffda59,
    className: 'GTP',
    classPosition: 3,
  },
  {
    carIdx: 1002,
    name: 'Bjørn Andersen',
    license: 'B 2.70',
    rating: 1256,
    phase: 0.3125,
    classColor: 0xffda59,
    className: 'GTP',
    classPosition: 5,
  },
  {
    carIdx: 1003,
    name: 'Ethan D Wilson',
    license: 'C 3.37',
    rating: 1300,
    phase: 0.475,
    classColor: 0x33ceff,
    className: 'LMP2',
    classPosition: 2,
  },
  {
    carIdx: 1004,
    name: 'Ben Schmid',
    license: 'D 3.39',
    rating: 1510,
    phase: 0.5125,
    classColor: 0xffda59,
    className: 'GTP',
    classPosition: 7,
  },
  {
    carIdx: 1005,
    name: 'Zoltán Szakács',
    license: 'C 3.71',
    rating: 1490,
    phase: 0.6,
    classColor: 0xffda59,
    className: 'GTP',
    classPosition: 9,
  },
  {
    carIdx: 1006,
    name: 'Jack Tomlinson2',
    license: 'D 3.59',
    rating: 1271,
    phase: 0.65,
    classColor: 0xffda59,
    className: 'GTP',
    classPosition: 11,
  },
  {
    carIdx: 1007,
    name: 'Romain Vergeon',
    license: 'D 2.95',
    rating: 1512,
    phase: 0.7375,
    classColor: 0x33ceff,
    className: 'LMP2',
    classPosition: 4,
  },
  {
    carIdx: 1008,
    name: 'Anguiano Perez',
    license: 'B 2.37',
    rating: 1505,
    phase: 0.8125,
    classColor: 0x33ceff,
    className: 'LMP2',
    classPosition: 6,
  },
  {
    carIdx: 1009,
    name: 'Liu Hang3',
    license: 'D 3.92',
    rating: 1444,
    phase: 0.8875,
    classColor: 0x33ceff,
    className: 'LMP2',
    classPosition: 8,
  },
  {
    carIdx: 1010,
    name: 'Thomas Searle',
    license: 'A 2.18',
    rating: 2401,
    phase: 0.975,
    classColor: 0x33ceff,
    className: 'LMP2',
    classPosition: 10,
  },
];

export const demoCarsBehind = (
  numberDriversBehind: number,
  distanceThreshold = -1.5,
  elapsedSec = 0
): CarBehind[] => {
  const range = Math.max(MIN_RANGE_SEC, Math.abs(distanceThreshold));
  return DEMO_DRIVERS.slice(0, numberDriversBehind)
    .map(({ phase, ...driver }) => {
      const progress =
        (((phase - elapsedSec / CATCH_UP_PERIOD_SEC) % 1) + 1) % 1;
      const gap = CLOSEST_GAP_SEC + progress * (range - CLOSEST_GAP_SEC);
      return {
        ...driver,
        distance: -gap,
        percent: Math.max(0, Math.min(100, (1 - gap / range) * 100)),
        lmuRating: undefined,
        isAI: false,
      };
    })
    .sort((a, b) => b.distance - a.distance);
};

const useDemoCarBehind = (): CarBehind[] => {
  const settings = useFasterCarsSettings();
  const numberDriversBehind = settings?.numberDriversBehind || 1;
  const distanceThreshold = settings?.distanceThreshold;
  const frameAt = useCallback(
    (elapsedSec: number) =>
      demoCarsBehind(numberDriversBehind, distanceThreshold, elapsedSec),
    [numberDriversBehind, distanceThreshold]
  );
  return useDemoFrame(true, frameAt, 100) ?? frameAt(0);
};

export default defineWidgetDemo('fastercarsfrombehind', [
  demoValue(useCarBehind, useDemoCarBehind),
]);
