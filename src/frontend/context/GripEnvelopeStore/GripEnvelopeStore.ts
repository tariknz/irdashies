import { create, useStore } from 'zustand';
import {
  GRIP_ENVELOPE_BUCKET_COUNT,
  bucketForAngle,
  gForceAngle,
  gForceMagnitude,
} from '../../domain/grip/gripMath';

/**
 * Tracks the biggest acceleration magnitude recorded at each angle around the
 * Grip widget's friction circle this session — the outer envelope that reads
 * as the car's apparent grip limit.
 *
 * MEMORY CAP (R3.2): `maxByBucket` is a fixed-length array of
 * `GRIP_ENVELOPE_BUCKET_COUNT` floats, allocated once and mutated in place by
 * `record`. It never grows and nothing is appended to it, however long a
 * session runs.
 *
 * There is deliberately no main-process processor behind this: LatAccel and
 * LongAccel are already projected onto `driver-controls.snapshot` (see
 * DriverControlsProcessor), and the envelope itself is pure per-sample
 * bookkeeping with nothing another widget or window needs — a renderer-side
 * store is the whole job.
 */
export interface GripEnvelopeState {
  /** Biggest magnitude (g) recorded in each angle bucket; mutated in place. */
  maxByBucket: number[];
  /**
   * Bumped only when a bucket's recorded max actually grows. The plot reads
   * `maxByBucket` directly from its own draw loop (same pattern as
   * LapTraceStore's active lap) and uses this only to know when to recompute
   * the envelope outline — not to re-render on every sample.
   */
  version: number;
  /** Record one sample's lat/long g-force, growing the envelope if it's a new max for its bucket. */
  record: (latG: number, longG: number) => void;
  /** Clear the envelope — e.g. the driver wants a fresh read after conditions change. */
  reset: () => void;
}

const emptyEnvelope = (): number[] =>
  new Array<number>(GRIP_ENVELOPE_BUCKET_COUNT).fill(0);

export const useGripEnvelopeStore = create<GripEnvelopeState>((set, get) => ({
  maxByBucket: emptyEnvelope(),
  version: 0,

  record: (latG, longG) => {
    const magnitude = gForceMagnitude(latG, longG);
    if (!(magnitude > 0)) return;
    const bucket = bucketForAngle(gForceAngle(latG, longG));
    const { maxByBucket } = get();
    if (magnitude > maxByBucket[bucket]) {
      maxByBucket[bucket] = magnitude;
      set((state) => ({ version: state.version + 1 }));
    }
  },

  reset: () => set({ maxByBucket: emptyEnvelope(), version: 0 }),
}));

/** The envelope's version only — read `useGripEnvelopeStore.getState().maxByBucket` directly to draw. */
export const useGripEnvelopeVersion = (): number =>
  useStore(useGripEnvelopeStore, (state) => state.version);
