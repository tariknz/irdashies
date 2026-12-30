import {
  defineWidgetDemo,
  demoValue,
} from '@irdashies/frontend/widgetDemo/demoable';
import { usePitStrategy } from './usePitStrategy';
import { demo } from './demoData';
export default defineWidgetDemo('pitstrategy', [
  demoValue(usePitStrategy, () => demo),
]);
