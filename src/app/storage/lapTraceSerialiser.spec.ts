import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../logger', () => ({ default: { warn: vi.fn() } }));

import logger from '../logger';
import {
  __stopLapTraceSerialiser,
  serialiseLapTrace,
  serialiseLapTraceInThread,
} from './lapTraceSerialiser';

const record = () => ({
  trackId: 7,
  samples: {
    length: 2,
    distanceM: new Float32Array([1.23456, 2.5]),
    timeSec: new Float32Array([0.123456, 0.2]),
    throttle: new Float32Array([0.34, 1]),
    gear: new Float32Array([2.4, 3]),
  },
});

describe('lap trace serialiser', () => {
  afterEach(() => __stopLapTraceSerialiser());

  it('rounds each sample channel to its precision', () => {
    const parsed = JSON.parse(serialiseLapTraceInThread(record()));
    expect(parsed.samples.distanceM).toEqual([1.23, 2.5]);
    expect(parsed.samples.timeSec).toEqual([0.1235, 0.2]);
    expect(parsed.samples.throttle).toEqual([0.34, 1]);
    expect(parsed.samples.gear).toEqual([2, 3]);
    expect(parsed.trackId).toBe(7);
  });

  it('gives the same text from the worker as in this thread', async () => {
    const value = record();
    await expect(serialiseLapTrace(value)).resolves.toBe(
      serialiseLapTraceInThread(value)
    );
    // Not the in-thread fallback, which warns when it takes over.
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('keeps answering in order for several laps at once', async () => {
    const values = [1, 2, 3].map((trackId) => ({ ...record(), trackId }));
    const texts = await Promise.all(values.map((v) => serialiseLapTrace(v)));
    expect(texts.map((t) => JSON.parse(t).trackId)).toEqual([1, 2, 3]);
  });

  it('rejects a value JSON cannot hold, and goes on serialising after it', async () => {
    await expect(
      serialiseLapTrace({ ...record(), extra: BigInt(1) })
    ).rejects.toThrow(/BigInt/);
    await expect(serialiseLapTrace(record())).resolves.toBe(
      serialiseLapTraceInThread(record())
    );
  });
});
