import type { FuelLapData } from '@irdashies/types';
import { useDemoFrame } from '@irdashies/frontend/widgetDemo/demoFrame';
import {
  defineWidgetDemo,
  demoValue,
} from '@irdashies/frontend/widgetDemo/demoable';
import {
  everySeconds,
  steppedDemoFrame,
} from '@irdashies/frontend/widgetDemo/demoFrame';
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
