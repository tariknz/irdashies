import { useEffect, useState } from 'react';
import {
  defineWidgetDemo,
  demoValue,
} from '@irdashies/frontend/widgetDemo/demoable';
import {
  useHeartRateSource,
  type HeartRateSource,
} from './hooks/useHeartRateSource';

const DEMO_HEART_RATE_INTERVAL_MS = 1000;

export const demoHeartRate = (tick: number) =>
  126 + Math.round(Math.sin(tick / 3) * 6);

const useDemoHeartRateSource = (): HeartRateSource => {
  const [bpm, setBpm] = useState(() => demoHeartRate(0));
  useEffect(() => {
    let tick = 0;
    const timer = setInterval(() => {
      tick++;
      setBpm(demoHeartRate(tick));
    }, DEMO_HEART_RATE_INTERVAL_MS);
    return () => clearInterval(timer);
  }, []);
  return { kind: 'sample', bpm };
};

export default defineWidgetDemo('heartrate', [
  demoValue(useHeartRateSource, useDemoHeartRateSource),
]);
