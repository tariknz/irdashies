import { beforeEach, describe, expect, it } from 'vitest';
import { GRIP_ENVELOPE_BUCKET_COUNT } from '../../domain/grip/gripMath';
import { useGripEnvelopeStore } from './GripEnvelopeStore';

describe('GripEnvelopeStore', () => {
  beforeEach(() => {
    useGripEnvelopeStore.getState().reset();
  });

  it('starts with a fixed-size, all-zero envelope', () => {
    const { maxByBucket } = useGripEnvelopeStore.getState();
    expect(maxByBucket).toHaveLength(GRIP_ENVELOPE_BUCKET_COUNT);
    expect(maxByBucket.every((value) => value === 0)).toBe(true);
  });

  it('records a sample into the bucket its angle falls into', () => {
    useGripEnvelopeStore.getState().record(0, 1); // pure forward
    const { maxByBucket } = useGripEnvelopeStore.getState();
    expect(maxByBucket[0]).toBeCloseTo(1, 10);
    expect(maxByBucket.filter((v) => v > 0)).toHaveLength(1);
  });

  it('bumps version only when a bucket grows', () => {
    const before = useGripEnvelopeStore.getState().version;
    useGripEnvelopeStore.getState().record(0, 1);
    expect(useGripEnvelopeStore.getState().version).toBe(before + 1);

    const afterFirst = useGripEnvelopeStore.getState().version;
    useGripEnvelopeStore.getState().record(0, 0.5); // smaller than the recorded max
    expect(useGripEnvelopeStore.getState().version).toBe(afterFirst);
  });

  it('keeps the larger of two samples landing in the same bucket', () => {
    useGripEnvelopeStore.getState().record(0, 1);
    useGripEnvelopeStore.getState().record(0, 1.5);
    useGripEnvelopeStore.getState().record(0, 0.8);
    expect(useGripEnvelopeStore.getState().maxByBucket[0]).toBeCloseTo(1.5, 10);
  });

  it('ignores a zero-magnitude sample', () => {
    useGripEnvelopeStore.getState().record(0, 0);
    expect(useGripEnvelopeStore.getState().version).toBe(0);
  });

  it('tracks independent buckets for different directions', () => {
    useGripEnvelopeStore.getState().record(0, 1.2); // forward
    useGripEnvelopeStore.getState().record(0, -1.1); // braking
    useGripEnvelopeStore.getState().record(1.3, 0); // right
    const { maxByBucket } = useGripEnvelopeStore.getState();
    expect(maxByBucket.filter((v) => v > 0)).toHaveLength(3);
  });

  it('reset clears the envelope and version back to zero', () => {
    useGripEnvelopeStore.getState().record(0, 1);
    useGripEnvelopeStore.getState().reset();
    const state = useGripEnvelopeStore.getState();
    expect(state.version).toBe(0);
    expect(state.maxByBucket.every((value) => value === 0)).toBe(true);
  });
});
