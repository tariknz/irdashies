import type { ActiveSimulator, LapTraceSource } from '@irdashies/types';

/**
 * The reference source a sim can actually supply. The same-car session best
 * comes from LMU's per-car inputs, which iRacing does not publish, so under
 * iRacing it falls back to the personal best. The saved choice is kept, and
 * applies again once LMU is running.
 *
 * Before a sim is detected the saved choice stands, so LMU does not briefly
 * load the personal best at startup.
 */
export const effectiveReferenceSource = (
  saved: LapTraceSource,
  simulator: ActiveSimulator | null
): LapTraceSource =>
  saved === 'session' && simulator === 'iracing' ? 'best' : saved;

/** The sources to leave out of the settings for the running sim. */
export const unavailableReferenceSources = (
  simulator: ActiveSimulator | null
): LapTraceSource[] => (simulator === 'iracing' ? ['session'] : []);
