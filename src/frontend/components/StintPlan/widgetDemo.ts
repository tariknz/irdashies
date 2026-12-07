import { useDemoFrame } from '@irdashies/frontend/widgetDemo/demoFrame';
import { demoRacePlanState, getDemoRacePlanSnapshot } from '@irdashies/domain';
import {
  defineWidgetDemo,
  demoValue,
} from '@irdashies/frontend/widgetDemo/demoable';
import {
  everySeconds,
  steppedDemoFrame,
} from '@irdashies/frontend/widgetDemo/demoFrame';
import { useStintPlanData, type StintPlanData } from './hooks/useStintPlanData';

const getDemoSnapshot = steppedDemoFrame(
  everySeconds(1),
  getDemoRacePlanSnapshot
);

const useDemoStintPlanData = (): StintPlanData => ({
  snapshot: useDemoFrame(true, getDemoSnapshot) ?? undefined,
  planState: demoRacePlanState,
});

export default defineWidgetDemo('stintplan', [
  demoValue(useStintPlanData, useDemoStintPlanData),
]);
