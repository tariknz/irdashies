import { describe, expect, it, vi } from 'vitest';
import type { Session, Telemetry } from '@irdashies/types';
import {
  activeDemoBeats,
  applyDemoSession,
  applyDemoTelemetry,
  createActiveDemoBeats,
  createDemoTelemetryPatcher,
  defineDemoTimeline,
  type DemoBeat,
} from './timeline';

const frame = (values: Partial<Record<keyof Telemetry, number>>): Telemetry =>
  Object.fromEntries(
    Object.entries(values).map(([key, value]) => [
      key,
      { name: key, unit: 'm/s', value: [value] },
    ])
  ) as unknown as Telemetry;

const beat = (id: string, start: number, duration: number): DemoBeat => ({
  id,
  start,
  duration,
});

describe('defineDemoTimeline', () => {
  it('rejects a loop without a positive length', () => {
    expect(() => defineDemoTimeline(0, [])).toThrow(/positive/);
    expect(() => defineDemoTimeline(Number.NaN, [])).toThrow(/positive/);
  });

  it('rejects a beat that starts before the loop or runs past its end', () => {
    expect(() => defineDemoTimeline(60, [beat('early', -1, 5)])).toThrow(
      /'early'/
    );
    expect(() => defineDemoTimeline(60, [beat('late', 58, 5)])).toThrow(
      /'late'/
    );
    expect(() => defineDemoTimeline(60, [beat('empty', 10, 0)])).toThrow(
      /'empty'/
    );
  });

  it('rejects two beats with the same id', () => {
    expect(() =>
      defineDemoTimeline(60, [beat('twice', 0, 5), beat('twice', 10, 5)])
    ).toThrow(/twice/);
  });

  it('accepts a beat that ends exactly at the end of the loop', () => {
    expect(defineDemoTimeline(60, [beat('last', 50, 10)]).beats).toHaveLength(
      1
    );
  });

  it('orders beats by start time, keeping the given order for equal starts', () => {
    const timeline = defineDemoTimeline(60, [
      beat('c', 30, 5),
      beat('a', 10, 5),
      beat('b', 10, 5),
    ]);
    expect(timeline.beats.map(({ id }) => id)).toEqual(['a', 'b', 'c']);
  });
});

describe('activeDemoBeats', () => {
  const timeline = defineDemoTimeline(60, [beat('pass', 10, 5)]);

  it('activates a beat from its start up to, not including, its end', () => {
    expect(activeDemoBeats(timeline, 9.99)).toEqual([]);
    expect(activeDemoBeats(timeline, 10).map(({ beat }) => beat.id)).toEqual([
      'pass',
    ]);
    expect(activeDemoBeats(timeline, 14.99)).toHaveLength(1);
    expect(activeDemoBeats(timeline, 15)).toEqual([]);
  });

  it('reports where the beat is and which loop is playing', () => {
    const [active] = activeDemoBeats(timeline, 60 * 2 + 12.5);
    expect(active.context).toEqual({
      loop: 2,
      loopTime: 12.5,
      beatTime: 2.5,
      progress: 0.5,
    });
  });

  it('plays the beat again on every loop', () => {
    for (const loop of [0, 1, 5]) {
      expect(activeDemoBeats(timeline, loop * 60 + 11)).toHaveLength(1);
      expect(activeDemoBeats(timeline, loop * 60 + 20)).toEqual([]);
    }
  });

  it('lists overlapping beats in timeline order', () => {
    const overlapping = defineDemoTimeline(60, [
      beat('long', 0, 30),
      beat('short', 5, 5),
    ]);
    expect(activeDemoBeats(overlapping, 7).map(({ beat }) => beat.id)).toEqual([
      'long',
      'short',
    ]);
  });
});

describe('createActiveDemoBeats', () => {
  it('finds the same beats as activeDemoBeats while reusing its entries', () => {
    const timeline = defineDemoTimeline(60, [
      beat('a', 0, 30),
      beat('b', 10, 30),
    ]);
    const activeAt = createActiveDemoBeats();
    const first = activeAt(timeline, 15);
    const firstEntry = first[0];
    expect(first).toEqual(activeDemoBeats(timeline, 15));
    const second = activeAt(timeline, 75);
    expect(second).toBe(first);
    expect(second[0]).toBe(firstEntry);
    expect(second).toEqual(activeDemoBeats(timeline, 75));
    expect(activeAt(timeline, 35).map((active) => active.beat.id)).toEqual([
      'b',
    ]);
  });
});

describe('createDemoTelemetryPatcher', () => {
  const timeline = defineDemoTimeline(60, [
    {
      ...beat('wind', 0, 30),
      telemetry: (current) => ({
        WindVel: [9],
        Speed: [(current.Speed.value[0] ?? 0) + 1],
      }),
    },
  ]);
  const values = (frame: Telemetry) => ({
    WindVel: frame.WindVel.value[0],
    Speed: frame.Speed.value[0],
  });

  it('patches the fresh frame as applyDemoTelemetry would', () => {
    const patch = createDemoTelemetryPatcher();
    const base = frame({ WindVel: 2, Speed: 40 });
    const expected = applyDemoTelemetry(timeline, { ...base }, 5);
    const fresh = { ...base };
    expect(patch.apply(activeDemoBeats(timeline, 5), fresh)).toBe(fresh);
    expect(values(fresh)).toEqual(values(expected));
    expect(base.WindVel.value).toEqual([2]);
  });

  it("puts back the base values once the beat ends, keeping the base's own updates", () => {
    const patch = createDemoTelemetryPatcher();
    const first = patch.apply(activeDemoBeats(timeline, 5), {
      ...frame({ WindVel: 2, Speed: 40 }),
    });
    const next = patch.apply(activeDemoBeats(timeline, 35), {
      ...first,
      Speed: frame({ Speed: 41 }).Speed,
    });
    expect(values(next)).toEqual({ WindVel: 2, Speed: 41 });
    expect(values(first)).toEqual({ WindVel: 9, Speed: 41 });
  });

  it('gives the unpatched cell of the frame it last patched', () => {
    const patch = createDemoTelemetryPatcher();
    const base = frame({ WindVel: 2, Speed: 40 });
    const patched = patch.apply(activeDemoBeats(timeline, 5), { ...base });
    expect(patch.base(patched, 'WindVel')).toBe(base.WindVel);
    expect(patch.base(patched, 'Speed')).toBe(base.Speed);
    expect(patch.base(base, 'WindVel')).toBe(base.WindVel);
    expect(patched.WindVel.value).toEqual([9]);
  });
});

describe('applyDemoTelemetry', () => {
  it('returns the frame itself while no beat is playing', () => {
    const timeline = defineDemoTimeline(60, [
      { ...beat('wind', 10, 5), telemetry: () => ({ WindVel: [9] }) },
    ]);
    const input = frame({ WindVel: 2 });
    expect(applyDemoTelemetry(timeline, input, 5)).toBe(input);
  });

  it('sets the patched values, keeps the cell metadata and leaves the input untouched', () => {
    const timeline = defineDemoTimeline(60, [
      { ...beat('wind', 10, 5), telemetry: () => ({ WindVel: [9] }) },
    ]);
    const input = frame({ WindVel: 2, WindDir: 1 });
    const output = applyDemoTelemetry(timeline, input, 12);
    expect(output).not.toBe(input);
    expect(output.WindVel).toEqual({
      name: 'WindVel',
      unit: 'm/s',
      value: [9],
    });
    expect(output.WindDir).toBe(input.WindDir);
    expect(input.WindVel.value).toEqual([2]);
  });

  it('passes the beat its progress and the frame so far', () => {
    const telemetry = vi.fn(() => ({}));
    const timeline = defineDemoTimeline(60, [
      { ...beat('watch', 10, 4), telemetry },
    ]);
    const input = frame({ WindVel: 2 });
    applyDemoTelemetry(timeline, input, 61 + 10);
    expect(telemetry).toHaveBeenCalledWith(input, {
      loop: 1,
      loopTime: 11,
      beatTime: 1,
      progress: 0.25,
    });
  });

  it('applies overlapping beats in order, each seeing the one before it', () => {
    const timeline = defineDemoTimeline(60, [
      {
        ...beat('gust', 5, 10),
        telemetry: (current) => ({
          WindVel: [(current.WindVel?.value[0] ?? 0) * 2],
        }),
      },
      {
        ...beat('calm', 0, 20),
        telemetry: () => ({ WindVel: [1], WindDir: [3] }),
      },
    ]);
    const output = applyDemoTelemetry(
      timeline,
      frame({ WindVel: 7, WindDir: 0 }),
      8
    );
    expect(output.WindVel.value).toEqual([2]);
    expect(output.WindDir.value).toEqual([3]);
  });
});

describe('applyDemoSession', () => {
  const session = { WeekendInfo: { TrackName: 'demo' } } as unknown as Session;
  const timeline = defineDemoTimeline(60, [
    {
      ...beat('rename', 10, 5),
      session: (current) => ({
        ...current,
        WeekendInfo: { ...current.WeekendInfo, TrackName: 'renamed' },
      }),
    },
  ]);

  it('edits the session only while the beat is playing', () => {
    expect(applyDemoSession(timeline, session, 5)).toBe(session);
    expect(applyDemoSession(timeline, session, 11).WeekendInfo.TrackName).toBe(
      'renamed'
    );
    expect(session.WeekendInfo.TrackName).toBe('demo');
  });
});
