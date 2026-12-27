import {
  defineWidgetDemo,
  demoValue,
} from '@irdashies/frontend/widgetDemo/demoable';
import { useRejoinGap } from './hooks/useRejoinGap';
import { findOpening, type GapSettings } from './rejoinGap';

const useDemoRejoinGap = (
  _playerIndex: number | undefined,
  settings: GapSettings
) => findOpening([0.6, 1.5, 2.8, 7], settings);

export default defineWidgetDemo('rejoin', [
  demoValue(useRejoinGap, useDemoRejoinGap),
]);
