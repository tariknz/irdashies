import { describe, expect, it } from 'vitest';
import type { Session, Telemetry } from '@irdashies/types';
import { GlobalFlags } from '../../types/irSdk/enums';
import { MapDriverStatusProcessor } from './MapDriverStatusProcessor';

const frame = (flags?: number[]) =>
  (flags ? { CarIdxSessionFlags: { value: flags } } : {}) as Telemetry;

describe('MapDriverStatusProcessor', () => {
  it('publishes one status per car in priority order, including past index 63', () => {
    const processor = new MapDriverStatusProcessor();
    const flags = Array<number>(96).fill(0);
    flags[7] = GlobalFlags.Repair | GlobalFlags.Black | GlobalFlags.Furled;
    flags[63] = GlobalFlags.Black | GlobalFlags.Furled;
    flags[95] = GlobalFlags.Furled;
    processor.onFrame(frame(flags));
    const first = processor.snapshot();
    expect(first.statusByCarIdx).toEqual({
      7: 'repair',
      63: 'penalty',
      95: 'slowdown',
    });

    flags[7] = GlobalFlags.Repair | GlobalFlags.Blue;
    processor.onFrame(frame(flags));
    expect(processor.snapshot()).toBe(first);

    flags[7] = GlobalFlags.Furled;
    flags[63] = 0;
    flags.length = 64;
    processor.onFrame(frame(flags));
    expect(processor.snapshot()).toEqual({
      statusByCarIdx: { 7: 'slowdown' },
      version: first.version + 1,
    });
    expect(first.statusByCarIdx?.[7]).toBe('repair');

    processor.onFrame(frame());
    const cleared = processor.snapshot();
    expect(cleared.statusByCarIdx).toBeNull();
    processor.onFrame(frame([GlobalFlags.Blue, GlobalFlags.Disqualify]));
    expect(processor.snapshot()).toBe(cleared);
  });

  it('clears across session boundaries and reads the replay seek destination', () => {
    const processor = new MapDriverStatusProcessor();
    const session = (SubSessionID: number) =>
      ({ WeekendInfo: { SubSessionID } }) as Session;
    processor.init(session(1));
    processor.onFrame(frame([GlobalFlags.Black]));
    const first = processor.snapshot();
    processor.init(session(1));
    expect(processor.snapshot()).toBe(first);
    processor.init(session(2));
    expect(processor.snapshot().statusByCarIdx).toBeNull();

    processor.onFrame(frame([GlobalFlags.Repair]));
    processor.onLifecycle({ type: 'sessionNumChange' });
    expect(processor.snapshot().statusByCarIdx).toBeNull();

    processor.onLifecycle({ type: 'enter', replay: true });
    processor.onFrame(frame([GlobalFlags.Furled]));
    expect(processor.snapshot().statusByCarIdx).toEqual({ 0: 'slowdown' });
    // Tape seeks disconnect before republishing the destination frame.
    processor.onLifecycle({ type: 'disconnect' });
    expect(processor.snapshot().statusByCarIdx).toBeNull();
    processor.onLifecycle({ type: 'enter', replay: true });
    processor.onFrame(frame([0, GlobalFlags.Black]));
    expect(processor.snapshot().statusByCarIdx).toEqual({ 1: 'penalty' });
  });
});
