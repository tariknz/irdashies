import { useEffect, useState } from 'react';
import {
  defineWidgetDemo,
  demoValue,
} from '@irdashies/frontend/widgetDemo/demoable';
import type { CornerSpeeds } from './hooks/cornerSpeedTracker';
import { useCornerSpeeds } from './hooks/useCornerSpeeds';
import { useDeltaSpeed } from './hooks/useDeltaSpeed';

export const DEMO_DELTA_INTERVAL_MS = 100;

export const demoDeltaKph = (tick: number) =>
  tick === 0 ? 4.2 : Math.sin(tick / 8) * 9;

const useDemoDeltaSpeed = (): number | null => {
  const [delta, setDelta] = useState(() => demoDeltaKph(0));
  useEffect(() => {
    let tick = 0;
    const timer = setInterval(() => {
      tick++;
      setDelta(demoDeltaKph(tick));
    }, DEMO_DELTA_INTERVAL_MS);
    return () => clearInterval(timer);
  }, []);
  return delta;
};

const DEMO_CORNER_SPEEDS: CornerSpeeds = {
  max: { current: 197 / 3.6, previous: 196 / 3.6 },
  min: { current: 124 / 3.6, previous: 127 / 3.6 },
};

export default defineWidgetDemo('deltaspeed', [
  demoValue(useDeltaSpeed, useDemoDeltaSpeed),
  demoValue(useCornerSpeeds, () => DEMO_CORNER_SPEEDS),
]);
