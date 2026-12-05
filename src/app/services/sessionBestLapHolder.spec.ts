import { describe, expect, it, vi } from 'vitest';
import type { SessionBestKey, SessionBestLap } from '@irdashies/types';
import {
  SessionBestLapHolder,
  type SessionBestLapPersistence,
} from './sessionBestLapHolder';

const key = (id: string): SessionBestKey => ({
  id,
  trackId: 42,
  carRef: `car-${id}`,
});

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
    holder.enterSession(key('a'));

    expect(holder.offer('a', lap(80))).toBe(true);
    expect(holder.offer('a', lap(81, 2))).toBe(false);
    expect(holder.offer('a', lap(79, 3))).toBe(true);

    expect(holder.current()?.carIdx).toBe(3);
  });

  it('refuses a lap from another session', () => {
    const holder = new SessionBestLapHolder();
    holder.enterSession(key('a'));

    expect(holder.offer('b', lap(70))).toBe(false);
    expect(holder.current()).toBeNull();
  });

  it('drops the lap on a new session but not on re-entering the same one', () => {
    const holder = new SessionBestLapHolder();
    holder.enterSession(key('a'));
    holder.offer('a', lap(80));

    expect(holder.enterSession(key('a'))).toBe(false);
    expect(holder.bestFor('a')?.lapTimeSec).toBe(80);

    expect(holder.enterSession(key('b'))).toBe(true);
    expect(holder.current()).toBeNull();
    expect(holder.bestFor('a')).toBeNull();
  });

  it('moves its revision on every change and only then', () => {
    const holder = new SessionBestLapHolder();
    const start = holder.revision();
    holder.enterSession(key('a'));
    expect(holder.revision()).toBe(start);

    holder.offer('a', lap(80));
    holder.offer('a', lap(90));
    expect(holder.revision()).toBe(start + 1);

    holder.clear();
    expect(holder.revision()).toBe(start + 2);
  });

  describe('with persistence', () => {
    const persistence = (stored: SessionBestLap | null) => {
      const save = vi.fn<SessionBestLapPersistence['save']>();
      const remove = vi.fn<SessionBestLapPersistence['remove']>();
      const load = vi.fn<SessionBestLapPersistence['load']>(() =>
        Promise.resolve(stored)
      );
      return { load, save, remove };
    };

    it('restores the stored lap for the same track and car', async () => {
      const store = persistence(lap(78, 9));
      const holder = new SessionBestLapHolder(store);

      holder.enterSession(key('a'));
      await Promise.resolve();

      expect(store.load).toHaveBeenCalledWith(42, 'car-a');
      expect(holder.bestFor('a')).toMatchObject({
        lapTimeSec: 78,
        restored: true,
      });
    });

    it('saves only a lap that beats the current best', async () => {
      const store = persistence(lap(78, 9));
      const holder = new SessionBestLapHolder(store);
      holder.enterSession(key('a'));
      await Promise.resolve();

      expect(holder.offer('a', lap(79))).toBe(false);
      expect(holder.offer('a', lap(77))).toBe(true);

      expect(store.save).toHaveBeenCalledTimes(1);
      expect(store.save).toHaveBeenCalledWith(42, 'car-a', lap(77));
    });

    it('keeps a faster lap captured before the stored one loads', async () => {
      const store = persistence(lap(80, 9));
      const holder = new SessionBestLapHolder(store);
      holder.enterSession(key('a'));
      holder.offer('a', lap(79));
      await Promise.resolve();

      expect(holder.current()).toMatchObject({ lapTimeSec: 79, carIdx: 1 });
    });

    it('saves the stored lap back when it replaces a slower one captured during the load', async () => {
      const store = persistence(lap(78, 9));
      const holder = new SessionBestLapHolder(store);
      holder.enterSession(key('a'));
      holder.offer('a', lap(80));
      await Promise.resolve();

      expect(holder.current()).toMatchObject({ lapTimeSec: 78, carIdx: 9 });
      expect(store.save).toHaveBeenLastCalledWith(42, 'car-a', lap(78, 9));
    });

    it('does not save a restored lap that replaced nothing', async () => {
      const store = persistence(lap(78, 9));
      const holder = new SessionBestLapHolder(store);
      holder.enterSession(key('a'));
      await Promise.resolve();

      expect(store.save).not.toHaveBeenCalled();
    });

    it('ignores a load that finishes after leaving for another car', async () => {
      const store = persistence(null);
      store.load.mockImplementation((_trackId, carRef) =>
        Promise.resolve(carRef === 'car-a' ? lap(78, 9) : null)
      );
      const holder = new SessionBestLapHolder(store);
      holder.enterSession(key('a'));
      holder.enterSession(key('b'));
      await Promise.resolve();

      expect(holder.bestFor('a')).toBeNull();
      expect(holder.bestFor('b')).toBeNull();
    });

    it('resets the current best, on disk too, and ignores a load still in flight', async () => {
      const store = persistence(lap(78, 9));
      const holder = new SessionBestLapHolder(store);
      holder.enterSession(key('a'));
      const before = holder.revision();

      expect(await holder.reset()).toBe(false);
      await Promise.resolve();
      expect(holder.current()).toBeNull();
      expect(store.remove).toHaveBeenCalledWith(42, 'car-a');

      expect(holder.offer('a', lap(80))).toBe(true);
      expect(await holder.reset()).toBe(true);
      expect(holder.current()).toBeNull();
      expect(holder.revision()).toBe(before + 2);
      expect(holder.offer('a', lap(81))).toBe(true);
    });

    it('does not bring a lap back when a later reset has already deleted it', async () => {
      const store = persistence(null);
      let failFirst: (error: Error) => void = () => undefined;
      store.remove
        .mockImplementationOnce(
          () =>
            new Promise<void>((_resolve, reject) => {
              failFirst = reject;
            })
        )
        .mockResolvedValueOnce(undefined);
      const holder = new SessionBestLapHolder(store);
      holder.enterSession(key('a'));
      await Promise.resolve();
      holder.offer('a', lap(80));

      const first = holder.reset();
      holder.offer('a', lap(79));
      expect(await holder.reset()).toBe(true);
      failFirst(new Error('disk'));

      await expect(first).rejects.toThrow('disk');
      expect(holder.current()).toBeNull();
    });

    it('keeps the lap and reports the failure when deleting it from disk fails', async () => {
      const store = persistence(null);
      store.remove.mockRejectedValue(new Error('disk'));
      const holder = new SessionBestLapHolder(store);
      holder.enterSession(key('a'));
      await Promise.resolve();
      holder.offer('a', lap(80));

      await expect(holder.reset()).rejects.toThrow('disk');
      expect(holder.current()).toMatchObject({ lapTimeSec: 80 });
    });
  });
});
