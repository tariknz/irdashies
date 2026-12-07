import { useDemoFrame } from '@irdashies/frontend/widgetDemo/demoFrame';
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
} from '@irdashies/frontend/widgetDemo/demoFrame';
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
