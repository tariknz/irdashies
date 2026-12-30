import { useChannelSnapshot } from '@irdashies/context';
import { demoable } from '@irdashies/frontend/widgetDemo/demoable';
export const usePitStrategy = demoable(() =>
  useChannelSnapshot('pit-strategy.snapshot', 1)
);
