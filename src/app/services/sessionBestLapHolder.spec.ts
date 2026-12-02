import { describe, expect, it } from 'vitest';
import type { SessionBestLap } from '@irdashies/types';
import { SessionBestLapHolder } from './sessionBestLapHolder';

const lap = (lapTimeSec: number, carIdx = 1): SessionBestLap => ({
  carIdx,
  driverName: `Driver ${carIdx}`,
  carName: 'Ferrari 488 GTE EVO',
  lapTimeSec,
  trackId: 42,
  trackConfigName: 'Full',
  carPath: 'ferrari_488',
  trackLengthM: 1000,
  samples: {
    length: 0,
    distanceM: new Float32Array(),
    timeSec: new Float32Array(),
    throttle: new Float32Array(),
    brake: new Float32Array(),
    speed: new Float32Array(),
    gear: new Float32Array(),
    absActive: new Float32Array(),
  },
  recordedAt: 0,
});

describe('SessionBestLapHolder', () => {
  it('keeps only a faster lap for the current session', () => {
    const holder = new SessionBestLapHolder();
    holder.enterSession('a');

    expect(holder.offer('a', lap(80))).toBe(true);
    expect(holder.offer('a', lap(81, 2))).toBe(false);
    expect(holder.offer('a', lap(79, 3))).toBe(true);

    expect(holder.current()?.carIdx).toBe(3);
  });

  it('refuses a lap from another session', () => {
    const holder = new SessionBestLapHolder();
    holder.enterSession('a');

    expect(holder.offer('b', lap(70))).toBe(false);
    expect(holder.current()).toBeNull();
  });

  it('drops the lap on a new session but not on re-entering the same one', () => {
    const holder = new SessionBestLapHolder();
    holder.enterSession('a');
    holder.offer('a', lap(80));

    expect(holder.enterSession('a')).toBe(false);
    expect(holder.bestFor('a')?.lapTimeSec).toBe(80);

    expect(holder.enterSession('b')).toBe(true);
    expect(holder.current()).toBeNull();
    expect(holder.bestFor('a')).toBeNull();
  });

  it('moves its revision on every change and only then', () => {
    const holder = new SessionBestLapHolder();
    const start = holder.revision();
    holder.enterSession('a');
    expect(holder.revision()).toBe(start);

    holder.offer('a', lap(80));
    holder.offer('a', lap(90));
    expect(holder.revision()).toBe(start + 1);

    holder.clear();
    expect(holder.revision()).toBe(start + 2);
  });
});
