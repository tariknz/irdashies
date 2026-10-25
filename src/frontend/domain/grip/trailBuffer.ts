/**
 * Fixed-capacity ring buffer of recent lat/long g-force samples for the Grip
 * widget's trail. Allocated once; pushing overwrites the oldest sample in place
 * so a 60 Hz stream never allocates.
 */
export interface TrailBuffer {
  xs: Float32Array;
  ys: Float32Array;
  /** Samples currently held, up to the capacity. */
  count: number;
  /** Slot the next sample is written to. */
  head: number;
}

export const createTrailBuffer = (capacity: number): TrailBuffer => ({
  xs: new Float32Array(capacity),
  ys: new Float32Array(capacity),
  count: 0,
  head: 0,
});

export const pushTrailSample = (
  trail: TrailBuffer,
  x: number,
  y: number
): void => {
  const capacity = trail.xs.length;
  trail.xs[trail.head] = x;
  trail.ys[trail.head] = y;
  trail.head = (trail.head + 1) % capacity;
  trail.count = Math.min(trail.count + 1, capacity);
};

/**
 * Slot in `xs`/`ys` of the nth sample counting from the oldest (0 = oldest,
 * `count - 1` = newest).
 */
export const trailIndex = (trail: TrailBuffer, n: number): number => {
  const capacity = trail.xs.length;
  return (trail.head - trail.count + n + capacity) % capacity;
};
