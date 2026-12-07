import { useCallback, useEffect, useState } from 'react';
import { demoable } from '@irdashies/frontend/widgetDemo/demoable';
import type { BroadcastEvent } from '../eventDetection';

/** Events waiting beyond this are dropped; a pile-up shows its first cars. */
const MAX_QUEUE = 4;

export interface EventQueue {
  current: BroadcastEvent | undefined;
  push: (event: BroadcastEvent) => void;
  drop: (unwanted: (event: BroadcastEvent) => boolean) => void;
}

const useLiveEventQueue = (showSeconds: number): EventQueue => {
  const [queue, setQueue] = useState<BroadcastEvent[]>([]);
  const push = useCallback(
    (event: BroadcastEvent) =>
      setQueue((q) =>
        q.some((e) => e.id === event.id) ? q : [...q, event].slice(0, MAX_QUEUE)
      ),
    []
  );
  const drop = useCallback(
    (unwanted: (event: BroadcastEvent) => boolean) =>
      setQueue((q) => (q.some(unwanted) ? q.filter((e) => !unwanted(e)) : q)),
    []
  );
  const current = queue[0];
  useEffect(() => {
    if (!current) return;
    const id = setTimeout(
      () => setQueue((q) => q.slice(1)),
      showSeconds * 1000
    );
    return () => clearTimeout(id);
  }, [current, showSeconds]);
  return { current, push, drop };
};

export const useEventQueue = demoable(useLiveEventQueue);
