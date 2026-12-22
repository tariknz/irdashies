import { demoable } from '@irdashies/frontend/widgetDemo/demoable';
import { useChannelSelector, useSessionDrivers } from '@irdashies/context';
import type { Driver, PitStopEstimateSnapshot } from '@irdashies/types';

const select = (s: PitStopEstimateSnapshot) => ({
  state: s.state,
  inStop: s.inStop,
  loss: s.lossSeconds,
  uncertain: s.trafficUncertain,
  ahead: s.aheadCarIdx,
  behind: s.behindCarIdx,
  aheadGap: s.aheadGapSeconds,
  behindGap: s.behindGapSeconds,
  needed: s.fuelStopNeeded,
});
export type Prediction = ReturnType<typeof select>;
const equal = (a: Prediction, b: Prediction) =>
  a.state === b.state &&
  a.inStop === b.inStop &&
  a.loss === b.loss &&
  a.uncertain === b.uncertain &&
  a.ahead === b.ahead &&
  a.behind === b.behind &&
  a.aheadGap === b.aheadGap &&
  a.behindGap === b.behindGap &&
  a.needed === b.needed;

export interface RejoinData {
  prediction?: Prediction;
  drivers?: readonly Pick<Driver, 'CarIdx' | 'CarNumber' | 'UserName'>[];
}
export const usePitRejoin = demoable(function useLivePitRejoin(): RejoinData {
  const prediction = useChannelSelector('pit-stop-estimate.snapshot', select, {
    rateHz: 4,
    equality: equal,
  });
  const drivers = useSessionDrivers();
  return { prediction, drivers };
});
