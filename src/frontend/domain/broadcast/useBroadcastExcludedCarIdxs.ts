import { useMemo } from 'react';
import { useSessionDrivers } from '@irdashies/context';
import type { ExcludedCar } from '@irdashies/types';
import { useBroadcastConfig } from './useBroadcastConfig';
import {
  excludedCarIdxs,
  excludedCarsKey,
  sanitizeExcludedCars,
} from './excludedCars';

const useExcludedCarsJson = (): string =>
  JSON.stringify(
    sanitizeExcludedCars(useBroadcastConfig('broadcast')?.excludedCars)
  );

export const useBroadcastExcludedCarsKey = (): string => {
  const json = useExcludedCarsJson();
  return useMemo(
    () => excludedCarsKey(JSON.parse(json) as ExcludedCar[]),
    [json]
  );
};

export const useBroadcastExcludedCarIdxs = (): ReadonlySet<number> => {
  const json = useExcludedCarsJson();
  const drivers = useSessionDrivers();
  return useMemo(
    () => excludedCarIdxs(drivers, JSON.parse(json) as ExcludedCar[]),
    [drivers, json]
  );
};
