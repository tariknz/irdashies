import {
  useDriverUserId,
  useRacePlanProgressSnapshot,
  useRacePlanState,
} from '@irdashies/context';
import { demoable } from '@irdashies/frontend/widgetDemo/demoable';

export interface StrategyTimelineData {
  snapshot: ReturnType<typeof useRacePlanProgressSnapshot>;
  planState: ReturnType<typeof useRacePlanState>;
  userId: ReturnType<typeof useDriverUserId>;
}

const useLiveStrategyTimelineData = (): StrategyTimelineData => ({
  snapshot: useRacePlanProgressSnapshot(),
  planState: useRacePlanState(),
  userId: useDriverUserId(),
});

export const useStrategyTimelineData = demoable(useLiveStrategyTimelineData);
