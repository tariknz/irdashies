import { useDemoFrame } from '@irdashies/context';
import {
  DEMO_DRIVER_IDS,
  demoRacePlanState,
  getDemoStrategyTimelineSnapshot,
} from '@irdashies/domain';
import {
  defineWidgetDemo,
  demoValue,
} from '@irdashies/frontend/widgetDemo/demoable';
import {
  everySeconds,
  steppedDemoFrame,
} from '@irdashies/utils/steppedDemoFrame';
import {
  useStrategyTimelineData,
  type StrategyTimelineData,
} from './hooks/useStrategyTimelineData';

const getDemoSnapshot = steppedDemoFrame(
  everySeconds(1),
  getDemoStrategyTimelineSnapshot
);

const useDemoStrategyTimelineData = (): StrategyTimelineData => ({
  snapshot: useDemoFrame(true, getDemoSnapshot) ?? undefined,
  planState: demoRacePlanState,
  userId: DEMO_DRIVER_IDS[1],
});

export default defineWidgetDemo('strategytimeline', [
  demoValue(useStrategyTimelineData, useDemoStrategyTimelineData),
]);
