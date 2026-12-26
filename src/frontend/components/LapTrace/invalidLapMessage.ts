import type { LapInvalidReason } from '@irdashies/types';

/**
 * What to tell the driver about a lap that can no longer become the
 * reference.
 *
 * Kept short enough to sit on one line in a narrowly-sized widget, and
 * deliberately plain: on a fresh session the first thing shown is almost
 * always the out-lap message, so these read as status, not as errors.
 *
 * `satisfies` rather than a plain annotation so a new reason added to the
 * union fails the build here instead of falling through to a blank line.
 */
const MESSAGE_KEYS = {
  'out-lap': 'invalidLap.outLap',
  'partial-lap': 'invalidLap.partialLap',
  reset: 'invalidLap.reset',
  pitted: 'invalidLap.pitted',
  'off-world': 'invalidLap.offTrack',
  incident: 'invalidLap.incident',
  // LMU reports a bare void flag with no cause attached, so none is claimed.
  'sim-invalidated': 'invalidLap.simInvalidated',
  spin: 'invalidLap.spin',
  discontinuity: 'invalidLap.discontinuity',
  'too-long': 'invalidLap.tooLong',
} satisfies Record<LapInvalidReason, string>;

export const invalidLapMessageKey = (reason: LapInvalidReason): string =>
  MESSAGE_KEYS[reason];
