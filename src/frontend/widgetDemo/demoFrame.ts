import { useEffect, useState } from 'react';

export const useDemoFrame = <T>(
  enabled: boolean,
  at: (elapsedSec: number) => T,
  intervalMs = 50
): T | null => {
  const [frame, setFrame] = useState<T | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const started = performance.now();
    const tick = () => setFrame(at((performance.now() - started) / 1000));
    tick();
    const timer = setInterval(tick, intervalMs);
    return () => {
      clearInterval(timer);
      setFrame(null);
    };
  }, [enabled, at, intervalMs]);
  return enabled ? (frame ?? at(0)) : null;
};

export const steppedDemoFrame = <T>(
  keyOf: (elapsedSec: number) => number,
  build: (elapsedSec: number) => T
): ((elapsedSec?: number) => T) => {
  let built = false;
  let key = 0;
  let lastElapsedSec = 0;
  let frame: T;
  return (elapsedSec = 0) => {
    const nextKey = keyOf(elapsedSec);
    if (!built || nextKey !== key || elapsedSec < lastElapsedSec) {
      built = true;
      key = nextKey;
      frame = build(elapsedSec);
    }
    lastElapsedSec = elapsedSec;
    return frame;
  };
};

export const everySeconds =
  (stepSec: number) =>
  (elapsedSec: number): number =>
    Math.floor(elapsedSec / stepSec);
