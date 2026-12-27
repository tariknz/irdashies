import type { LapTraceSource } from '@irdashies/types';

export type ImportedLapSource = Exclude<
  LapTraceSource,
  'best' | 'session' | 'optimal'
>;

/**
 * An imported lap is stored globally rather than under the track and car it
 * was driven on, so it can be plotted whatever session is running. Comparing a
 * lap from another circuit is rarely useful, but refusing to show the file the
 * driver just picked is worse than letting them see it and decide.
 *
 * `missingKey` is the text to show while the slot is empty.
 */
export const importedLapSlots = {
  garage61: {
    trackId: -61,
    carPath: '__garage61_import__',
    missingKey: 'reference.importGarage61InSettings',
  },
  manual: {
    trackId: -62,
    carPath: '__ibt_import__',
    missingKey: 'reference.importIbtInSettings',
  },
} satisfies Record<
  ImportedLapSource,
  { trackId: number; carPath: string; missingKey: string }
>;
