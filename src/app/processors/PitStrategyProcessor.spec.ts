import { describe, it, expect, vi } from 'vitest';
import type { Session, Telemetry, PitStopRecord } from '@irdashies/types';
import { CLIO_PIT_PROFILE, TrackLocation } from '@irdashies/types';
import {
  toSession,
  toTelemetry,
  type ReplayFixture,
} from '../../testing/replayFixture';
import roadAmerica from '../../../test-data/fixtures/multiclass-road-america.json';
import { ChannelBus } from '../bridge/channelBus';
import { createDefaultProcessorHost } from './processorRegistry';
import { PitStrategyProcessor } from './PitStrategyProcessor';
import type { ProcessorFactoryContext } from './ProcessorHost';
import {
  forecast,
  rankStrategy,
  strategyInterval,
} from './pitStop/strategyModel';
import { strategySettings } from './pitStop/strategySettings';

const profile = { ...CLIO_PIT_PROFILE, fuelPerLap: 2, fuelRate: 2 };
const base = {
  profile,
  completed: 0,
  total: 70,
  required: 1,
  lane: 18,
  known: true,
  stops: [],
  time: 0,
};
const { OnTrack, InPitStall, ApproachingPits } = TrackLocation;

function fixture(replay = false, size = 1) {
  const session = {
    WeekendInfo: { SubSessionID: 123, SimMode: replay ? 'replay' : 'full' },
    DriverInfo: {
      DriverCarIdx: 0,
      Drivers: Array.from({ length: size }, (_, CarIdx) => ({
        CarIdx,
        UserName: 'Car ' + CarIdx,
        CarClassID: 1,
        CarClassEstLapTime: 100,
        CarID: 8,
        CarPath: profile.carPath,
      })),
    },
  } as unknown as Session;
  const model = vi.fn<() => import('@irdashies/types').PitStopModelFile>();
  const context = {
    snapshot: (name: string) =>
      name === 'session-timing.snapshot'
        ? { sessionNum: 0, sessionType: 'Race', totalRaceLaps: 60 }
        : { liveClassPosition: [] },
  } as unknown as ProcessorFactoryContext;
  const processor = new PitStrategyProcessor(context, model, async (update) => {
    update({
      ...strategySettings(),
      profiles: new Map([[profile.carPath, profile]]),
    });
  });
  processor.init(session);
  function frame(t: number, surface = OnTrack, lap = 0, playing = false) {
    const raw = {
      SessionTime: [t],
      IsReplayPlaying: [playing],
      SessionNum: [0],
      SessionState: [4],
      ReplayFrameNum: [60 * t],
      CarIdxTrackSurface: Array(size).fill(surface),
      CarIdxLapCompleted: Array(size).fill(lap),
      CarIdxLap: Array(size).fill(lap + 1),
      CarIdxOnPitRoad: Array(size).fill(surface !== OnTrack),
      CarIdxClassPosition: Array.from({ length: size }, (_, i) => i + 1),
      CarIdxLapDistPct: Array.from({ length: size }, (_, i) => 0.99 - i * 0.01),
      CarIdxF2Time: Array.from({ length: size }, (_, i) => (size - i) * 2),
    };
    processor.onFrame(
      Object.fromEntries(
        Object.entries(raw).map(([key, value]) => [key, { value }])
      ) as unknown as Telemetry
    );
    return processor.snapshot();
  }
  return { processor, frame, model };
}

describe('Pit strategy', () => {
  it('keeps saved lane data out of replay files and spectator playback', () => {
    const file = fixture(true);
    file.frame(0);
    expect(file.model).not.toHaveBeenCalled();
    const live = fixture();
    live.frame(0);
    expect(live.model).toHaveBeenCalledTimes(1);
    live.frame(1, OnTrack, 0, true);
    expect(live.model).toHaveBeenCalledTimes(1);
    live.frame(2);
    expect(live.model).toHaveBeenCalledTimes(2);
  });
  it('ignores reversed F2 times when ranking equal strategies', () => {
    expect(
      fixture(false, 3)
        .frame(0)
        .rows.map((r) => r.effective)
    ).toEqual([1, 2, 3]);
  });
  it('handles the line, whole laps, pit road and missing progress', () => {
    const ahead = { lap: 4, pct: 0.25, pit: false },
      behind = { lap: 2, pct: 0.75, pit: false };
    const ref = {
      pointPos: new Float32Array([0.25, 0.75]),
      times: new Float32Array([20, 80]),
      interval: 0.5,
      pointsCount: 2,
      tangents: new Float32Array(2),
      startTime: 0,
      finishTime: 100,
      lastTrackedPct: 1,
      isCleanLap: true,
    };
    expect(strategyInterval(ahead, behind, 100, ref)).toBe(140);
    expect(strategyInterval(ahead, { ...behind, pit: true }, 100, ref)).toBe(
      150
    );
    expect(strategyInterval(ahead, { ...behind, pct: -1 }, 100)).toBeNull();
    expect(strategyInterval(behind, ahead, 100)).toBeNull();
    expect(strategyInterval(ahead, { ...behind, pct: 1 }, 100, ref)).toBe(120);
  });
  it('charges two lane visits for 80 L, without duplicating the total fuel', () => {
    expect(forecast(base)).toEqual({ next: 30, loss: 81, cpsOnly: false });
  });
  it('counts a refill toward two compulsory stops and times one splash', () => {
    expect(forecast({ ...base, total: 40, required: 2 }).loss).toBe(51.25);
    expect(forecast({ ...base, total: 20 })).toEqual({
      next: null,
      cpsOnly: true,
      loss: 20.75,
    });
  });
  it('deducts prior refuelling and never invents missing fuel data', () => {
    const stop = {
      lap: 20,
      stallSeconds: 12.5,
      stallEnteredAt: null,
    } as PitStopRecord;
    expect(
      forecast({ ...base, completed: 25, total: 50, stops: [stop] })
    ).toEqual({ next: 40, loss: 30.5, cpsOnly: false });
    expect(
      forecast({ ...base, completed: 25, profile: undefined, stops: [stop] })
    ).toEqual({ next: 40, loss: null, cpsOnly: false });
    expect(forecast({ ...base, known: false }).loss).toBeNull();
  });
  it('does not charge an extra visit for fuel being added now', () => {
    const stop = {
      lap: 30,
      stallSeconds: 0,
      stallEnteredAt: 100,
    } as PitStopRecord;
    const result = forecast({
      ...base,
      total: 40,
      completed: 29,
      time: 105,
      stops: [stop],
    });
    expect(result).toEqual({ loss: 7.5, next: null, cpsOnly: false });
  });
  it('preserves live order while ranking the whole class', () => {
    const { rows } = fixture(false, 50).frame(0);
    expect(rows).toHaveLength(50);
    const field = rows.map((row, i) => ({
      row,
      gap: i * 2,
      loss: i === 0 ? 31 : 0,
    }));
    rankStrategy(field);
    expect(rows[0]).toMatchObject({ position: 1, effective: 16 });
    expect(rows[1].effective).toBe(1);
  });
  it.each([false, true])(
    'tracks stall visits once and ignores drive-throughs, replay=%s',
    (replay) => {
      const { frame } = fixture(replay);
      frame(0);
      frame(1, ApproachingPits);
      expect(frame(2).rows[0].stops).toEqual([]);
      frame(3, ApproachingPits);
      const stopped = frame(4, InPitStall);
      expect(stopped.rows[0].stops).toEqual([1]);
      expect(frame(4, InPitStall)).toBe(stopped);
      frame(5, InPitStall);
      frame(6, ApproachingPits);
      expect(frame(7).rows[0].stops).toEqual([1]);
      expect(frame(1).seeking).toBe(true);
      const resumed = frame(2, OnTrack, 2);
      expect(resumed.historyKnown).toBe(false);
      expect(resumed.rows[0].effective).toBeNull();
      expect(frame(300).rows).toEqual([]);
    }
  );
  it('clears state on disconnect and detects partial sessions', () => {
    const { frame, processor } = fixture();
    expect(frame(110, OnTrack, 4).historyKnown).toBe(false);
    processor.onLifecycle();
    expect(processor.snapshot().rows).toEqual([]);
    expect(frame(0).historyKnown).toBe(true);
  });
  it('keeps field snapshots to one per second at 10 Hz', () => {
    const { frame } = fixture(false, 50);
    const outputs = new Set(
      Array.from({ length: 100 }, (_, i) => frame(i / 10))
    );
    expect(outputs.size).toBe(10);
  });
  it('isolates class rows and resets demand on a recorded multiclass session', () => {
    const capture = roadAmerica as unknown as ReplayFixture;
    const session = toSession(capture);
    const bus = new ChannelBus();
    const send = vi.fn();
    const logError = vi.fn();
    const host = createDefaultProcessorHost({
      bus,
      logError,
      metrics: { markStart: vi.fn(), markEnd: vi.fn() },
      referenceLapPersistence: { load: () => null, save: () => undefined },
    });
    host.enterSession(false);
    host.onSession(session, capture.meta.sessionNum);
    bus.subscribe(
      { id: 15, isDestroyed: () => false, isVisible: () => true, send },
      'pit-strategy.snapshot',
      1
    );
    try {
      for (const frame of capture.frames) host.onFrame(toTelemetry(frame));
      expect(logError).not.toHaveBeenCalled();
      const snapshot = host.snapshot('pit-strategy.snapshot');
      expect(snapshot?.rows.length).toBeGreaterThan(1);
      expect(snapshot?.historyKnown).toBe(false);
      const roster = session.DriverInfo.Drivers;
      const mine = roster.find(
        (d) => d.CarIdx === session.DriverInfo.DriverCarIdx
      );
      for (const row of snapshot?.rows ?? []) {
        expect(roster.find((d) => d.CarIdx === row.idx)?.CarClassID).toBe(
          mine?.CarClassID
        );
        expect(row.effective).toBeNull();
      }
      bus.unsubscribe(15, 'pit-strategy.snapshot');
      expect(host.snapshot('pit-strategy.snapshot')).toBeUndefined();
    } finally {
      host.dispose();
    }
  });
  it('does not activate without demand', () => {
    const host = createDefaultProcessorHost({
      bus: new ChannelBus(),
      metrics: { markStart: vi.fn(), markEnd: vi.fn() },
      referenceLapPersistence: {
        load: () => null,
        save: () => undefined,
      },
    });
    expect(host.snapshot('pit-strategy.snapshot')).toBeUndefined();
    host.dispose();
  });
});
