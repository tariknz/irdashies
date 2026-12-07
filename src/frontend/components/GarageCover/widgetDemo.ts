import { useDemoFrame } from '@irdashies/frontend/widgetDemo/demoFrame';
import {
  defineWidgetDemo,
  demoValue,
} from '@irdashies/frontend/widgetDemo/demoable';
import { useGarageState, type GarageState } from './hooks/useGarageState';

const IN_GARAGE: GarageState = [true, true, false];
const ON_TRACK: GarageState = [false, false, true];

export const demoGarageState = (elapsedSec = 0): GarageState =>
  elapsedSec % 8 < 5 ? IN_GARAGE : ON_TRACK;

const useDemoGarageState = (): GarageState =>
  useDemoFrame(true, demoGarageState) ?? demoGarageState();

export default defineWidgetDemo('garagecover', [
  demoValue(useGarageState, useDemoGarageState),
]);
