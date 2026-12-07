import { useEffect, useState } from 'react';
import {
  defineWidgetDemo,
  demoValue,
} from '@irdashies/frontend/widgetDemo/demoable';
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

export default defineWidgetDemo('deltaspeed', [
  demoValue(useDeltaSpeed, useDemoDeltaSpeed),
]);
