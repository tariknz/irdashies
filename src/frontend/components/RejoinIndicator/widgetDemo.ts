import {
  defineWidgetDemo,
  demoValue,
} from '@irdashies/frontend/widgetDemo/demoable';
import { useCarBehindGap } from './hooks/useCarBehindGap';

const DEMO_GAP_SECONDS = 1.5;

const useDemoCarBehindGap = (): number => DEMO_GAP_SECONDS;

export default defineWidgetDemo('rejoin', [
  demoValue(useCarBehindGap, useDemoCarBehindGap),
]);
