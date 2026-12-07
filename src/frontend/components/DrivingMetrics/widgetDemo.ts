import type { FuelLapData } from '@irdashies/types';
import { useDemoFrame } from '@irdashies/context';
import {
  defineWidgetDemo,
  demoValue,
} from '@irdashies/frontend/widgetDemo/demoable';
import {
  everySeconds,
  steppedDemoFrame,
} from '@irdashies/utils/steppedDemoFrame';
import { useStintLaps } from './hooks/useStintLaps';
import { getDemoStintLaps } from './stintHistoryDemo';

const getDemoStintLapsFrame = steppedDemoFrame(
  everySeconds(1),
  getDemoStintLaps
);

const useDemoStintLaps = (): readonly FuelLapData[] =>
  useDemoFrame(true, getDemoStintLapsFrame) ?? getDemoStintLaps();

export default defineWidgetDemo('stinthistory', [
  demoValue(useStintLaps, useDemoStintLaps),
]);
