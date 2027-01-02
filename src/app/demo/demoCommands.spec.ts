import { describe, expect, it } from 'vitest';
import { TrackLocation } from '@irdashies/types';
import { playerOffBeat } from './demoPlayerOff';
import { diveBeat, threeWideBeat } from './demoTraffic';
import { createWreckBeat } from './demoWreck';
import type { DemoBeat, DemoBeatContext, DemoWorld } from './timeline';

const world = (aheadPct: number): DemoWorld => {
  const carLapDistPct = new Array<number>(8).fill(-1);
  carLapDistPct[1] = 0.1;
  carLapDistPct[2] = aheadPct;
  return {
    trackLength: 5000,
    playerCarIdx: 1,
    carLapDistPct,
    carTrackSurfaces: carLapDistPct.map(() => TrackLocation.OnTrack),
    carOnPitRoad: carLapDistPct.map(() => false),
    carEstLapSecs: carLapDistPct.map(() => 100),
    paceCarIdx: 0,
    escorts: new Map(),
  };
};

const at = (beat: DemoBeat, beatTime: number): DemoBeatContext => ({
  loop: 0,
  loopTime: beat.start + beatTime,
  beatTime,
  progress: beatTime / beat.duration,
});

const commandsAt = (beat: DemoBeat, demoWorld: DemoWorld, beatTime: number) =>
  beat.cars?.(demoWorld, at(beat, beatTime)) ?? [];

describe('demo beat commands', () => {
  it.each([
    ['gt3-dive', diveBeat, 1, 2],
    ['three-wide', threeWideBeat, 15, 16],
    ['player-off', playerOffBeat, 3, 4],
  ])(
    '%s returns the same commands on every tick of a phase',
    (_id, beat, first, second) => {
      const demoWorld = world(0.2);
      const commands = commandsAt(beat, demoWorld, first);
      expect(commands.length).toBeGreaterThan(0);
      expect(commandsAt(beat, demoWorld, second)).toBe(commands);
    }
  );

  it('reuses one command for the wreck, updated each tick', () => {
    const beat = createWreckBeat();
    const demoWorld = world(0.2);
    const first = commandsAt(beat, demoWorld, 1);
    const firstCommand = first[0];
    const firstPace = firstCommand?.pace;
    const second = commandsAt(beat, demoWorld, 2);
    expect(second).toBe(first);
    expect(second[0]).toBe(firstCommand);
    expect(second[0]?.carIdx).toBe(2);
    expect(second[0]?.pace).toBeLessThan(firstPace ?? 0);
  });
});
