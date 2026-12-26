import { demoable } from '@irdashies/frontend/widgetDemo/demoable';
import { useChannelSelector, useSessionDrivers } from '@irdashies/context';
import type {
  Driver,
  FuelConfig,
  PitRejoinProjection,
  PitRejoinTraffic,
  PitStopEstimateSnapshot,
} from '@irdashies/types';

const selectTraffic = (s: PitRejoinTraffic, all: boolean) => ({
  position: s.position,
  uncertain: all ? s.trafficUncertain : s.classTraffic?.uncertain,
  ahead: all ? s.aheadCarIdx : (s.classTraffic?.ahead ?? null),
  behind: all ? s.behindCarIdx : (s.classTraffic?.behind ?? null),
  aheadGap: all ? s.aheadGapSeconds : (s.classTraffic?.aheadGap ?? null),
  behindGap: all ? s.behindGapSeconds : (s.classTraffic?.behindGap ?? null),
});
const selectRejoin = (all: boolean) => (s: PitStopEstimateSnapshot) => ({
  ...selectTraffic(s.fuelTraffic ?? s, all),
  loss: s.lossSeconds,
  state: s.state,
  inStop: s.inStop,
  leaveNow: s.leaveNow && {
    ...selectTraffic(s.leaveNow, all),
    loss: s.leaveNow.lossSeconds,
  },
  needed: s.fuelStopNeeded,
});
const selectAll = selectRejoin(true);
const selectClass = selectRejoin(false);
type Traffic = Omit<ReturnType<typeof selectTraffic>, 'position'> &
  Pick<PitRejoinProjection, 'position'> & { loss: number | null };
export type Prediction = Traffic &
  Pick<ReturnType<typeof selectAll>, 'state' | 'inStop' | 'needed'> & {
    leaveNow?: Traffic;
  };
const equalTraffic = (a: Traffic, b: Traffic) =>
  a.position?.classBefore === b.position?.classBefore &&
  a.position?.classAfter === b.position?.classAfter &&
  a.position?.overallBefore === b.position?.overallBefore &&
  a.position?.overallAfter === b.position?.overallAfter &&
  a.loss === b.loss &&
  a.uncertain === b.uncertain &&
  a.ahead === b.ahead &&
  a.behind === b.behind &&
  a.aheadGap === b.aheadGap &&
  a.behindGap === b.behindGap;
const equal = (a: Prediction, b: Prediction) =>
  equalTraffic(a, b) &&
  (a.leaveNow && b.leaveNow
    ? equalTraffic(a.leaveNow, b.leaveNow)
    : a.leaveNow === b.leaveNow) &&
  a.state === b.state &&
  a.inStop === b.inStop &&
  a.needed === b.needed;

export interface RejoinData {
  prediction?: Prediction;
  drivers?: readonly Pick<Driver, 'CarIdx' | 'CarNumber' | 'UserName'>[];
}
export const usePitRejoin = demoable(function useLivePitRejoin(
  traffic?: FuelConfig['rejoinTraffic']
): RejoinData {
  const prediction = useChannelSelector(
    'pit-stop-estimate.snapshot',
    traffic === 'all' ? selectAll : selectClass,
    {
      rateHz: 4,
      rateHzForSelection: (value) => (value?.inStop ? 1 : 4),
      equality: equal,
    }
  );
  const drivers = useSessionDrivers();
  return { prediction, drivers };
});
