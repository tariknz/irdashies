import {
  useRacePlanProgressSnapshot,
  useRacePlanState,
} from '@irdashies/context';
import { demoable } from '@irdashies/frontend/widgetDemo/demoable';

export interface StintPlanData {
  snapshot: ReturnType<typeof useRacePlanProgressSnapshot>;
  planState: ReturnType<typeof useRacePlanState>;
}

const useLiveStintPlanData = (): StintPlanData => ({
  snapshot: useRacePlanProgressSnapshot(),
  planState: useRacePlanState(),
});

export const useStintPlanData = demoable(useLiveStintPlanData);
