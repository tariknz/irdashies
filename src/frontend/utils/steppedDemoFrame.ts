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
