import { describe, it, expect } from 'vitest';
import type { Driver, GridPlayback, SessionResults } from '@irdashies/types';
import { entries, gridConfig, timeline, frameAt, jump } from './gridModel';

const drivers = Array.from(
  { length: 15 },
  (_, i) =>
    ({
      CarIdx: i,
      UserName: 'Nick ' + i,
      SimUserName: 'Driver ' + i,
      CarClassID: i % 2,
      LeagueClassKey: i % 2 ? 'league/am' : 'league/pro',
      CarClassShortName: i % 2 ? 'Pro-Am' : 'Pro',
    }) as Driver
);
const results = drivers.map(
  (_, i) =>
    ({
      CarIdx: i,
      Position: i,
      ClassPosition: Math.floor(i / 2),
      FastestTime: i === 14 ? -1 : 90 + i / 8,
    }) as SessionResults
);
const field = entries(drivers, results, new Set(), true);
const playing: GridPlayback = {
  started: 1000,
  offset: 0,
  paused: false,
  mode: 'manual',
  gridding: false,
};
describe('Starting Grid', () => {
  it('accepts zero-based qualifying and one-based heat results without losing pole', () => {
    expect(field[0]).toMatchObject({
      name: 'Nick 0',
      position: 1,
      pole: true,
      result: '1:30.000',
    });
    expect(field[1]).toMatchObject({
      position: 2,
      pole: true,
      result: '1:30.125',
    });
    expect(field[3].result).toBe('+0.250');
    expect(field.at(-1)?.result).toBe('No time');
    expect(
      entries(
        drivers,
        results.map((r) => ({ ...r, Position: r.Position + 1 })),
        new Set(),
        true
      )
    ).toEqual(field);
  });
  it('uses the shipped exclusion ranks and class poles before calculating gaps', () => {
    const clean = entries(drivers, results, new Set([0]), false);
    expect(clean[0]).toMatchObject({
      name: 'Driver 1',
      position: 1,
      classPosition: 1,
    });
    expect(clean[1]).toMatchObject({
      pole: true,
      result: '1:30.250',
      position: 2,
    });
    expect(results[2].Position).toBe(2);
  });
  it('resolves a registered or selected league class independently of camera focus', () => {
    expect(timeline(field, gridConfig({ mode: 'mine' })).total).toBe(0);
    expect(
      timeline(field, gridConfig({ mode: 'mine' }), 'league/am').total
    ).toBe(7);
    expect(
      timeline(
        field,
        gridConfig({ mode: 'selected', selectedClass: 'league/pro' })
      ).total
    ).toBe(8);
    expect(
      timeline(field, gridConfig(), undefined, 'league/am').pages[0].heading
    ).toBe('Pro-Am');
  });
  it.each(['fade', 'slide'] as const)(
    'pages within each class using %s',
    (effect) => {
      const c = gridConfig({ effect, mode: 'classes', rows: 3 });
      const t = timeline(field, c);
      expect(t.pages.map((p) => p.rows.length)).toEqual([6, 2, 6, 1]);
      const first = frameAt(t, c, playing, 1000);
      if (!first) throw new Error('Missing first page');
      expect(first.last).toBe(6);
      expect(jump(t, c, first, 1)).toBe(11700);
      expect(frameAt(t, c, playing, 12700)?.first).toBe(6);
      expect(frameAt(t, c, playing, 1000 + t.duration)).toBeUndefined();
      expect(
        frameAt(t, { ...c, finish: 'loop' }, playing, 1000 + t.duration)?.index
      ).toBe(0);
      expect(
        frameAt(t, { ...c, finish: 'hold' }, playing, 1000 + t.duration)?.last
      ).toBe(15);
    }
  );
  it('scrolls, pauses and seeks to the last full viewport', () => {
    const c = gridConfig();
    const t = timeline(field, c);
    expect(frameAt(t, c, playing, 6000)?.first).toBe(2);
    const first = frameAt(t, c, playing, 1000);
    if (!first) throw new Error('Missing initial rows');
    const offset = jump(t, c, first, 1);
    expect(
      frameAt(t, c, { ...playing, paused: true, offset }, 999999)
    ).toMatchObject({ first: 4, last: 15, wait: undefined });
    expect(
      frameAt(t, c, { ...playing, mode: 'auto', gridding: true }, 1000)
    ).toBeUndefined();
    expect(
      frameAt(
        t,
        { ...c, automatic: true },
        { ...playing, mode: 'auto', gridding: true },
        1000
      )
    ).toBeDefined();
  });
});
