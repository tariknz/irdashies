import { useEffect, useMemo, useRef } from 'react';
import { useBroadcastConfig } from '@irdashies/domain/broadcast/useBroadcastConfig';
import { useBroadcastExcludedCarIdxs } from '@irdashies/domain/broadcast/useBroadcastExcludedCarIdxs';
import { useDriverStandings } from '@irdashies/domain/standings/useDriverStandings';
import {
  defineWidgetDemo,
  demoValue,
} from '@irdashies/frontend/widgetDemo/demoable';
import { useEventQueue, type EventQueue } from './hooks/useEventQueue';
import { previewEvent } from './previewEvents';

const ignoreLiveEvent = () => undefined;

const useDemoEventQueue = (showSeconds: number): EventQueue => {
  const { current, push, drop } = useEventQueue.live(showSeconds);
  const kinds = useBroadcastConfig('broadcastevents')?.kinds;
  const excludedCarIdxs = useBroadcastExcludedCarIdxs();
  const groups = useDriverStandings(undefined, {
    showAll: true,
    excludedCarIdxs,
  });
  const carIdxs = useRef<number[]>([]);

  useEffect(() => {
    carIdxs.current = groups.flatMap(([, drivers]) =>
      drivers.map((driver) => driver.carIdx)
    );
  }, [groups]);

  useEffect(() => {
    let n = 0;
    const fire = () => {
      const event = previewEvent(n++, carIdxs.current, kinds);
      if (event) push(event);
    };
    const first = setTimeout(fire, 1000);
    const next = setInterval(fire, (showSeconds + 1) * 1000);
    return () => {
      clearTimeout(first);
      clearInterval(next);
    };
  }, [kinds, push, showSeconds]);

  return useMemo(
    () => ({ current, drop, push: ignoreLiveEvent }),
    [current, drop]
  );
};

export default defineWidgetDemo('broadcastevents', [
  demoValue(useEventQueue, useDemoEventQueue),
]);
