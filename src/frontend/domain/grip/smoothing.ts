/**
 * One step of an exponential moving average, expressed as a time constant so
 * the amount of smoothing does not depend on how often samples arrive.
 *
 * `alpha = 1 - exp(-dt / tau)` is the weight given to the new sample. After
 * `tau` ms the filter has covered about 63% of a step change. A long gap (a
 * pause, a replay seek) drives alpha towards 1, so the output jumps to the new
 * value instead of dragging stale state across the gap.
 *
 * @param prev the previous smoothed value
 * @param next the new instantaneous value
 * @param dtMs time since `prev` was produced, in milliseconds
 * @param tauMs smoothing time constant in milliseconds; 0 or less disables it
 */
export const smoothTowards = (
  prev: number,
  next: number,
  dtMs: number,
  tauMs: number
): number => {
  if (!(tauMs > 0) || !(dtMs >= 0)) return next;
  const alpha = 1 - Math.exp(-dtMs / tauMs);
  return prev + (next - prev) * alpha;
};
