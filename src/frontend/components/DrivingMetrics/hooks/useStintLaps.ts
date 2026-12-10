import type { FuelLapData } from '@irdashies/types';
import { useFuelProjectionSnapshot } from '@irdashies/context';
import { demoable } from '@irdashies/frontend/widgetDemo/demoable';

const NO_LAPS: readonly FuelLapData[] = [];

const useLiveStintLaps = (): readonly FuelLapData[] =>
  useFuelProjectionSnapshot()?.completedLaps ?? NO_LAPS;

export const useStintLaps = demoable(useLiveStintLaps);
