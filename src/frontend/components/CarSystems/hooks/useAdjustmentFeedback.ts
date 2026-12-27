import { useEffect, useRef, useState } from 'react';
import type { CarSystemsSnapshot } from '@irdashies/types';

const FEEDBACK_DURATION_MS = 3000;

interface AdjustmentFeedback {
  direction: 'up' | 'down';
  version: number;
}

const EMPTY_FEEDBACK: ReadonlyMap<string, AdjustmentFeedback> = new Map();

export const useAdjustmentFeedback = (
  snapshot: CarSystemsSnapshot | undefined,
  carPath: string | undefined,
  eventId: number | undefined
) => {
  const [feedback, setFeedback] = useState(EMPTY_FEEDBACK);
  const previous = useRef<
    | {
        snapshot: CarSystemsSnapshot;
        carPath: string | undefined;
        eventId: number | undefined;
      }
    | undefined
  >(undefined);
  const timers = useRef(new Map<string, number>());

  useEffect(() => {
    const baseline = previous.current;
    previous.current = snapshot?.discovered
      ? { snapshot, carPath, eventId }
      : undefined;
    const activeTimers = timers.current;

    if (
      !snapshot?.discovered ||
      !baseline ||
      baseline.carPath !== carPath ||
      baseline.eventId !== eventId ||
      baseline.snapshot.sessionNum !== snapshot.sessionNum ||
      baseline.snapshot.version > snapshot.version
    ) {
      activeTimers.forEach((timer) => window.clearTimeout(timer));
      activeTimers.clear();
      setFeedback(EMPTY_FEEDBACK);
      return;
    }

    const before = new Map(
      baseline.snapshot.adjustments.map((entry) => [entry.key, entry])
    );
    const updates = new Map<string, AdjustmentFeedback>();
    for (const { key, value, precision, unit } of snapshot.adjustments) {
      const old = before.get(key);
      const displayed = Number(value.toFixed(precision));
      if (!old || old.precision !== precision || old.unit !== unit) continue;
      const previousValue = Number(old.value.toFixed(precision));
      if (displayed === previousValue) continue;

      updates.set(key, {
        direction: displayed > previousValue ? 'up' : 'down',
        version: snapshot.version,
      });
      window.clearTimeout(activeTimers.get(key));
      const timer = window.setTimeout(() => {
        if (activeTimers.get(key) !== timer) return;
        activeTimers.delete(key);
        setFeedback((current) => {
          const next = new Map(current);
          next.delete(key);
          return next;
        });
      }, FEEDBACK_DURATION_MS);
      activeTimers.set(key, timer);
    }

    const validKeys = new Set(snapshot.adjustments.map(({ key }) => key));
    let removed = false;
    for (const [key, timer] of activeTimers) {
      if (validKeys.has(key)) continue;
      window.clearTimeout(timer);
      activeTimers.delete(key);
      removed = true;
    }

    if (removed || updates.size > 0) {
      setFeedback(
        (current) =>
          new Map(
            [...current, ...updates].filter(([key]) => validKeys.has(key))
          )
      );
    }
  }, [snapshot, carPath, eventId]);

  useEffect(() => {
    const activeTimers = timers.current;
    return () => {
      activeTimers.forEach((timer) => window.clearTimeout(timer));
      activeTimers.clear();
    };
  }, []);

  return feedback;
};
