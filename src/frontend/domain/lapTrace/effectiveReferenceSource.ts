import type { ActiveSimulator, LapTraceSource } from '@irdashies/types';

/**
 * The reference source that can actually be supplied, falling back to the
 * personal best when the saved one cannot:
 *
 * - The same-car session best comes from LMU's per-car inputs, which iRacing
 *   does not publish.
 * - The optimal lap is built corner by corner, so it needs the track's corners:
 *   see useOptimalLapAvailable.
 *
 * The saved choice is kept, and applies again where it can. Before the sim or
 * the track is known the saved choice stands, so nothing briefly loads the
 * personal best at startup.
 */
export const effectiveReferenceSource = (
  saved: LapTraceSource,
  simulator: ActiveSimulator | null,
  optimalLapAvailable?: boolean
): LapTraceSource =>
  (saved === 'session' && simulator === 'iracing') ||
  (saved === 'optimal' && optimalLapAvailable === false)
    ? 'best'
    : saved;

/** The sources to leave out of the settings for the running sim. */
export const unavailableReferenceSources = (
  simulator: ActiveSimulator | null
): LapTraceSource[] => (simulator === 'iracing' ? ['session'] : []);
