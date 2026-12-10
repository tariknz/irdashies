import { useEffect, useState } from 'react';
import type { Driver } from '@irdashies/types';
import { useFocusCarIdx, useSessionDrivers } from '@irdashies/context';
import {
  defineWidgetDemo,
  demoValue,
} from '@irdashies/frontend/widgetDemo/demoable';
import { useSlowCarAhead } from './hooks/useSlowCarAhead';
import { useSlowCarAheadSettings } from './hooks/useSlowCarAheadSettings';

type SlowCarAheadData = ReturnType<typeof useSlowCarAhead>;

const CYCLE_MS = 4000;
const INTERVAL_MS = 50;

export const demoSlowCarAhead = (
  elapsedMs: number,
  maxDistance: number,
  driver: Driver
): NonNullable<SlowCarAheadData> => {
  const cycleProgress = (elapsedMs % CYCLE_MS) / (CYCLE_MS / 2);
  const factor = cycleProgress <= 1 ? cycleProgress : 2 - cycleProgress;
  return {
    driver,
    isStopped: factor < 0.25 || factor > 0.75,
    distance: factor * maxDistance,
    isOffTrack: factor > 0.5 && factor < 0.75,
  };
};

const useDemoSlowCarAhead = (): SlowCarAheadData => {
  const { maxDistance } = useSlowCarAheadSettings();
  const focusCarIdx = useFocusCarIdx();
  const driver = useSessionDrivers()?.find(
    (d) => d.CarIdx !== focusCarIdx && !d.CarIsPaceCar
  );
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    let ticks = 0;
    const timer = setInterval(() => {
      ticks += 1;
      setElapsedMs(ticks * INTERVAL_MS);
    }, INTERVAL_MS);
    return () => clearInterval(timer);
  }, []);

  return driver ? demoSlowCarAhead(elapsedMs, maxDistance, driver) : null;
};

export default defineWidgetDemo('slowcarahead', [
  demoValue(useSlowCarAhead, useDemoSlowCarAhead),
]);
