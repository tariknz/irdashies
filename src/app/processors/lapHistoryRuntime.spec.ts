import { describe, expect, it, vi } from 'vitest';
import type { LapHistorySnapshot, Session, Telemetry } from '@irdashies/types';
import { TrackLocation } from '@irdashies/types';
import { ChannelBus } from '../bridge/channelBridge';
import { createSessionLifecycle } from '../sessionLifecycle';
import { watchLapHistoryDemand } from '../lapHistoryDemand';
import {
  LapHistoryRuntime,
  type LapHistoryPersistence,
  type StoredLapHistory,
} from './lapHistoryRuntime';

const raceSession = (subSessionId = 123): Session =>
  ({
    WeekendInfo: { SubSessionID: subSessionId },
    SessionInfo: { Sessions: [{ SessionNum: 0, SessionType: 'Race' }] },
    DriverInfo: { Drivers: [{ CarIdx: 0, UserName: 'Test' }] },
  }) as unknown as Session;

interface FrameFixture {
  sessionTime?: number;
  sessionNum?: number;
  laps: number[];
}

const frame = (fixture: FrameFixture): Telemetry =>
  ({
    SessionTime: { value: [fixture.sessionTime ?? 0] },
    SessionNum: { value: [fixture.sessionNum ?? 0] },
    CarIdxLap: { value: fixture.laps },
    CarIdxClassPosition: { value: fixture.laps.map(() => 1) },
    CarIdxOnPitRoad: { value: fixture.laps.map(() => false) },
    CarIdxTrackSurface: {
      value: fixture.laps.map(() => TrackLocation.OnTrack),
    },
  }) as unknown as Telemetry;

const newMetrics = () => ({ markStart: vi.fn(), markEnd: vi.fn() });

const newPersistence = (stored: StoredLapHistory | null = null) => ({
  save: vi.fn<LapHistoryPersistence['save']>(),
  seal: vi.fn<LapHistoryPersistence['seal']>(),
  load: vi.fn<LapHistoryPersistence['load']>(() => Promise.resolve(stored)),
});

/** Lets the persistence promise settle before the next frame. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const crossingCount = (snapshot: LapHistorySnapshot, carIdx: number): number =>
  snapshot.count[carIdx];

const writeCrossing = (
  target: LapHistorySnapshot,
  carIdx: number,
  lap: number,
  sessionTime: number
): void => {
  const slot = carIdx * target.capacity;
  (target.lap as number[])[slot] = lap;
  (target.sessionTime as number[])[slot] = sessionTime;
  (target.classPosition as number[])[slot] = 1;
  (target.flags as number[])[slot] = 0;
  (target.count as number[])[carIdx] = 1;
  (target.start as number[])[carIdx] = 0;
};

const liveZeroId = () => {
  const lifecycle = createSessionLifecycle();
  let now = 0;
  const bus = new ChannelBus({ now: () => now });
  const runtime = new LapHistoryRuntime(
    bus,
    lifecycle,
    newMetrics(),
    newPersistence()
  );
  lifecycle._onEnter({ replay: false });
  runtime.onSession(raceSession(0));
  const tick = (
    sessionNum: number,
    lap: number,
    sessionTime: number,
    watching = false
  ) => {
    now += 1000;
    const sample = frame({ sessionNum, sessionTime, laps: [lap] });
    sample.IsReplayPlaying = {
      value: [watching],
    } as Telemetry['IsReplayPlaying'];
    lifecycle._onTelemetry(sample);
    runtime.onFrame(sample);
  };
  return { runtime, bus, tick };
};

describe('LapHistoryRuntime', () => {
  it('resumes the live race in Gantry after repeated seeks without replacing or duplicating crossings', () => {
    const { runtime, bus, tick } = liveZeroId();
    const delivered: number[][] = [];
    bus.subscribe(
      {
        id: 1,
        isDestroyed: () => false,
        isVisible: () => true,
        send: (_channel, _name, payload) => {
          // Copy on delivery, as the processor reuses its arrays.
          const history = payload as LapHistorySnapshot;
          if (history.sessionNum === 2)
            delivered.push(history.sessionTime.slice(0, history.count[0]));
        },
      },
      'lap-history.snapshot'
    );
    tick(0, 1, 20);
    tick(0, 2, 40);
    tick(2, 1, 100);
    tick(2, 2, 121);
    tick(2, 3, 142);
    const id = runtime.getCurrentSessionId();
    tick(0, 4, 200, true);
    expect(runtime.getTemporaryHistory(2)?.count[0]).toBe(2);
    delivered.length = 0;
    tick(2, 3, 150);
    expect(delivered).toEqual([[121, 142]]);
    tick(2, 4, 163);
    expect(runtime.snapshot().count[0]).toBe(3);
    expect(runtime.getTemporaryHistory(2)?.count[0]).toBe(3);
    expect(delivered.at(-1)).toEqual([121, 142, 163]);

    tick(0, 4, 200, true);
    tick(0, 5, 221, true);
    tick(1, 2, 70, true);
    tick(2, 1, 100, true);
    tick(2, 2, 121, true);
    tick(2, 4, 170);
    tick(2, 5, 184);
    expect(runtime.getCurrentSessionId()).toBe(id);
    expect(runtime.snapshot().count[0]).toBe(4);
    expect(runtime.snapshot().lap.slice(0, 4)).toEqual([1, 2, 3, 4]);
    expect(runtime.getTemporaryHistory(2)?.sessionTime.slice(0, 4)).toEqual([
      121, 142, 163, 184,
    ]);
    expect(delivered.at(-1)).toEqual([121, 142, 163, 184]);
    expect(runtime.getTemporaryHistory(0)?.sessionTime[0]).toBe(40);
  });

  it.each(['SessionID', 'TrackID'] as const)(
    'starts a spectated zero-ID event when %s changes before telemetry',
    (field) => {
      const { runtime, tick } = liveZeroId();
      tick(2, 1, 100);
      tick(2, 2, 121);
      const next = raceSession(0);
      next.WeekendInfo[field] = 42;
      runtime.onSession(next);
      const id = runtime.getCurrentSessionId();
      tick(0, 1, 10, true);
      tick(0, 2, 31, true);
      expect(runtime.getCurrentSessionId()).toBe(id);
      expect(runtime.getTemporaryHistory(2)).toBeNull();
      expect(runtime.getTemporaryHistory(0)?.sessionTime[0]).toBe(31);
    }
  );

  it('records the new event once its identity catches up with telemetry', () => {
    const { runtime, tick } = liveZeroId();
    tick(2, 1, 100);
    tick(2, 2, 121);
    tick(0, 0, 0, true);
    const next = raceSession(0);
    next.WeekendInfo.TrackID = 42;
    runtime.onSession(next);
    tick(0, 1, 10, true);
    tick(0, 2, 31, true);
    expect(runtime.getTemporaryHistory(2)).toBeNull();
    expect(runtime.getTemporaryHistory(0)?.sessionTime[0]).toBe(31);
  });

  it('preserves the race when playback stops in an earlier phase', () => {
    const { runtime, tick } = liveZeroId();
    tick(2, 1, 100);
    tick(2, 2, 121);
    const id = runtime.getCurrentSessionId();
    tick(0, 0, 0, true);
    tick(0, 4, 200, true);
    tick(0, 4, 200, false);
    tick(0, 4, 201, false);
    tick(2, 2, 125);
    tick(2, 3, 142);
    expect(runtime.getCurrentSessionId()).toBe(id);
    expect(runtime.snapshot().sessionTime.slice(0, 2)).toEqual([121, 142]);
  });

  it('retains the furthest race time across a rewind followed by a cross-phase seek', () => {
    const { tick, runtime } = liveZeroId();
    tick(2, 1, 100);
    tick(2, 2, 121);
    tick(2, 3, 142);
    tick(2, 1, 110, true);
    tick(0, 4, 200, true);
    tick(2, 1, 115, true);
    tick(2, 2, 121, true);
    tick(2, 3, 142, true);
    tick(2, 4, 163);
    const race = runtime.snapshot();
    expect(race.sessionTime.slice(0, race.count[0])).toEqual([121, 142, 163]);
    tick(3, 1, 5);
    tick(3, 2, 26);
    expect(runtime.snapshot().sessionTime[0]).toBe(26);
  });

  it('recognizes a new practice after several seconds of spectating', () => {
    const { runtime, tick } = liveZeroId();
    tick(2, 1, 100);
    tick(2, 2, 121);
    const id = runtime.getCurrentSessionId();
    tick(0, 0, 0.2, true);
    tick(0, 0, 1.2, true);
    tick(0, 0, 5, true);
    tick(0, 0, 5.2);
    expect(runtime.getCurrentSessionId()).not.toBe(id);
    expect(runtime.getTemporaryHistory(2)).toBeNull();
  });

  it('drops old race and practice laps when spectating becomes live in an earlier phase', () => {
    const { runtime, tick } = liveZeroId();
    tick(0, 1, 20);
    tick(0, 2, 40);
    tick(2, 1, 100);
    tick(2, 2, 121);
    const id = runtime.getCurrentSessionId();
    runtime.onSession(raceSession(0));
    tick(0, 0, 0, true);
    tick(0, 0, 1);
    expect(runtime.getCurrentSessionId()).not.toBe(id);
    expect(runtime.getTemporaryHistory(2)).toBeNull();
    expect(runtime.getTemporaryHistory(0)).toBeNull();
    expect(runtime.snapshot().count[0]).toBe(0);
    tick(0, 1, 21);
    expect(runtime.getTemporaryHistory(0)?.sessionTime[0]).toBe(21);
    tick(2, 1, 100);
    expect(runtime.snapshot().count[0]).toBe(0);
  });

  it('keeps zero-ID phases together only until the next live event', () => {
    const lifecycle = createSessionLifecycle();
    const persistence = newPersistence();
    const runtime = new LapHistoryRuntime(
      new ChannelBus(),
      lifecycle,
      newMetrics(),
      persistence
    );
    const phase = (sessionNum: number, lap: number) => {
      runtime.onSession(raceSession(0));
      const first = frame({ sessionNum, laps: [lap] });
      lifecycle._onTelemetry(first);
      runtime.onFrame(first);
      runtime.onFrame(frame({ sessionNum, sessionTime: 30, laps: [lap + 1] }));
    };
    lifecycle._onEnter({ replay: false });
    phase(0, 5);
    const firstId = runtime.getCurrentSessionId();
    expect(firstId).toMatch(/^live:/);
    phase(1, 1);
    phase(2, 2);
    expect(runtime.getCurrentSessionId()).toBe(firstId);
    expect(runtime.getTemporaryHistory(0)?.lap[0]).toBe(5);
    expect(runtime.getTemporaryHistory(1)?.lap[0]).toBe(1);
    expect(runtime.getTemporaryHistory(2)?.lap[0]).toBe(2);

    // Returning to practice without a disconnect starts another event.
    phase(0, 0);
    const secondId = runtime.getCurrentSessionId();
    expect(secondId).not.toBe(firstId);
    expect(runtime.getTemporaryHistory(0)?.count[0]).toBe(1);
    expect(runtime.getTemporaryHistory(2)).toBeNull();
    lifecycle._onDisconnect();
    expect(runtime.getTemporaryHistory(0)).toBeNull();
    lifecycle._onEnter({ replay: false });
    phase(0, 0);
    expect(runtime.getCurrentSessionId()).not.toBe(secondId);
    expect(runtime.snapshot().count[0]).toBe(1);
    expect(persistence.load).not.toHaveBeenCalled();
    expect(persistence.save).not.toHaveBeenCalled();
    expect(persistence.seal).not.toHaveBeenCalled();
  });

  it('drops old crossings when the event changes at the same phase number', async () => {
    const persistence = newPersistence();
    const runtime = new LapHistoryRuntime(
      new ChannelBus(),
      createSessionLifecycle(),
      newMetrics(),
      persistence
    );
    runtime.onSession(raceSession(123));
    await settle();
    runtime.onFrame(frame({ laps: [1] }));
    runtime.onFrame(frame({ laps: [2] }));
    runtime.onSession(raceSession(0));
    expect(persistence.seal).toHaveBeenCalledWith('123', expect.anything());
    expect(runtime.snapshot().count[0]).toBe(0);
    runtime.onFrame(frame({ laps: [3] }));
    runtime.onFrame(frame({ laps: [4] }));
    const next = raceSession(0);
    next.WeekendInfo.TrackID = 99;
    runtime.onSession(next);
    expect(runtime.snapshot().count[0]).toBe(0);
    runtime.onFrame(frame({ laps: [5] }));
    runtime.onFrame(frame({ laps: [6] }));
    runtime.onSession(raceSession(456));
    expect(runtime.snapshot().count[0]).toBe(0);
    expect(persistence.load.mock.calls).toEqual([['123'], ['456']]);
    expect(persistence.save).toHaveBeenCalledTimes(1);
  });

  it('ignores a nonzero restore arriving in a zero-ID event and recovers on reconnect', async () => {
    const lifecycle = createSessionLifecycle();
    const apply = vi.fn((target: LapHistorySnapshot) => {
      writeCrossing(target, 0, 24, 540);
      return true;
    });
    const persistence = newPersistence({ sessionNums: [0], apply });
    const runtime = new LapHistoryRuntime(
      new ChannelBus(),
      lifecycle,
      newMetrics(),
      persistence
    );
    runtime.onSession(raceSession(123));
    runtime.onSession(raceSession(0));
    await settle();
    runtime.onFrame(frame({ laps: [0] }));
    expect(apply).not.toHaveBeenCalled();
    lifecycle._onDisconnect();
    lifecycle._onEnter({ replay: false });
    runtime.onSession(raceSession(123));
    await settle();
    runtime.onFrame(frame({ laps: [25] }));
    expect(runtime.snapshot().lap[0]).toBe(24);
    expect(apply).toHaveBeenCalledOnce();
  });

  it('seals live laps before a replay file takes over and recovers on returning live', async () => {
    const lifecycle = createSessionLifecycle();
    const persistence = newPersistence();
    const runtime = new LapHistoryRuntime(
      new ChannelBus(),
      lifecycle,
      newMetrics(),
      persistence
    );
    runtime.onSession(raceSession(123));
    await settle();
    runtime.onFrame(frame({ laps: [1] }));
    runtime.onFrame(frame({ laps: [2], sessionTime: 121 }));
    const sealed: number[][] = [];
    persistence.seal.mockImplementation((_id, snapshot) => {
      sealed.push([
        snapshot.count[0],
        snapshot.lap[0],
        snapshot.sessionTime[0],
      ]);
    });
    runtime.updateReplayPaused(true);
    const replay = raceSession(123);
    replay.WeekendInfo.SimMode = 'replay';
    runtime.onSession(replay);
    expect(persistence.seal).toHaveBeenCalledWith('123', expect.anything());
    expect(sealed).toEqual([[1, 1, 121]]);
    const offline = raceSession(0);
    offline.WeekendInfo.SimMode = 'replay';
    runtime.onSession(offline);
    runtime.onFrame(frame({ sessionNum: 2, laps: [24] }));
    runtime.onFrame(frame({ sessionNum: 0, laps: [0] }));
    expect(runtime.getTemporaryHistory(0)).toBeNull();
    expect(runtime.snapshot().count[0]).toBe(0);
    runtime.onSession(replay);
    expect(persistence.load.mock.calls).toEqual([['123']]);
    persistence.load.mockResolvedValueOnce({
      sessionNums: [0],
      apply: (target) => {
        writeCrossing(target, 0, sealed[0][1], sealed[0][2]);
        return true;
      },
    });
    runtime.updateReplayPaused(false);
    runtime.onSession(raceSession(123));
    expect(persistence.load.mock.calls).toEqual([['123'], ['123']]);
    expect(persistence.seal).toHaveBeenCalledOnce();
    expect(persistence.save).toHaveBeenCalledOnce();
    await settle();
    runtime.onFrame(frame({ laps: [2], sessionTime: 130 }));
    const restored = runtime.snapshot();
    expect([
      restored.count[0],
      restored.lap[0],
      restored.sessionTime[0],
    ]).toEqual([1, 1, 121]);
  });

  it('keeps the live zero-ID event across a replay seek but resets on a fresh entry', () => {
    const lifecycle = createSessionLifecycle();
    const runtime = new LapHistoryRuntime(
      new ChannelBus(),
      lifecycle,
      newMetrics(),
      newPersistence()
    );
    runtime.onSession(raceSession(0));
    const id = runtime.getCurrentSessionId();
    const race = frame({ sessionNum: 2, laps: [1] });
    lifecycle._onTelemetry(race);
    runtime.onFrame(race);
    runtime.onFrame(frame({ sessionNum: 2, laps: [2] }));
    const seek = frame({ sessionNum: 0, laps: [0] });
    seek.IsReplayPlaying = { value: [true] } as Telemetry['IsReplayPlaying'];
    lifecycle._onTelemetry(seek);
    runtime.onFrame(seek);
    expect(runtime.getCurrentSessionId()).toBe(id);
    expect(runtime.getTemporaryHistory(2)?.count[0]).toBe(1);
    lifecycle._onEnter({ replay: false });
    runtime.onSession(raceSession(0));
    expect(runtime.getCurrentSessionId()).not.toBe(id);
    expect(runtime.getTemporaryHistory(2)).toBeNull();
  });

  it('provides temporary tape history when a browser source starts demanding it', async () => {
    const lifecycle = createSessionLifecycle();
    const bus = new ChannelBus();
    const persistence = newPersistence();
    const runtime = new LapHistoryRuntime(
      bus,
      lifecycle,
      newMetrics(),
      persistence
    );
    const stopDemand = watchLapHistoryDemand(
      bus,
      { widgets: [] },
      () => () => undefined,
      (needed) => runtime.updateEnabled(needed)
    );
    const browserSource = {
      id: 1,
      isDestroyed: () => false,
      isVisible: () => true,
      send: vi.fn(),
    };
    try {
      lifecycle._onEnter({ replay: true });
      runtime.onSession(raceSession());
      await settle();

      bus.subscribe(browserSource, 'lap-history.snapshot');
      runtime.onFrame(frame({ sessionTime: 100, laps: [4] }));
      runtime.onFrame(frame({ sessionTime: 190, laps: [5] }));
      expect(crossingCount(runtime.snapshot(), 0)).toBe(1);
      expect(persistence.load).not.toHaveBeenCalled();
      expect(persistence.save).not.toHaveBeenCalled();
      bus.unsubscribe(browserSource.id, 'lap-history.snapshot');
      lifecycle._onDisconnect();
      expect(crossingCount(runtime.snapshot(), 0)).toBe(0);
      expect(persistence.save).not.toHaveBeenCalled();
      expect(persistence.seal).not.toHaveBeenCalled();

      // Switching back to a live source must still resume normal recording.
      lifecycle._onEnter({ replay: false });
      runtime.onSession(raceSession(456));
      await settle();
      bus.subscribe(browserSource, 'lap-history.snapshot');
      runtime.onFrame(frame({ sessionTime: 100, laps: [4] }));
      runtime.onFrame(frame({ sessionTime: 190, laps: [5] }));
      expect(crossingCount(runtime.snapshot(), 0)).toBe(1);
      expect(persistence.save).toHaveBeenCalledWith('456', runtime.snapshot());
    } finally {
      stopDemand();
      runtime.dispose();
    }
  });

  it('resumes temporary tape history when the replay-file pause ends', async () => {
    const lifecycle = createSessionLifecycle();
    const persistence = newPersistence();
    const runtime = new LapHistoryRuntime(
      new ChannelBus(),
      lifecycle,
      newMetrics(),
      persistence
    );
    runtime.onSession(raceSession());
    await settle();
    lifecycle._onEnter({ replay: true });

    runtime.updateReplayPaused(true);
    runtime.updateReplayPaused(false);
    runtime.onFrame(frame({ sessionTime: 100, laps: [4] }));
    runtime.onFrame(frame({ sessionTime: 190, laps: [5] }));
    expect(crossingCount(runtime.snapshot(), 0)).toBe(1);
    expect(persistence.save).not.toHaveBeenCalled();
    runtime.dispose();
  });

  it('records temporary tape history while replay-file mode stays active', async () => {
    const lifecycle = createSessionLifecycle();
    const bus = new ChannelBus();
    const publish = vi.spyOn(bus, 'publish');
    const persistence = newPersistence();
    const runtime = new LapHistoryRuntime(
      bus,
      lifecycle,
      newMetrics(),
      persistence
    );
    lifecycle._onEnter({ replay: true });
    runtime.onSession(raceSession());
    runtime.updateReplayPaused(true);
    await settle();

    runtime.onFrame(frame({ sessionTime: 100, laps: [4] }));
    runtime.onFrame(frame({ sessionTime: 190, laps: [5] }));

    expect(crossingCount(runtime.snapshot(), 0)).toBe(1);
    expect(publish).toHaveBeenCalledWith(
      'lap-history.snapshot',
      runtime.snapshot()
    );
    expect(persistence.load).not.toHaveBeenCalled();
    expect(persistence.save).not.toHaveBeenCalled();
    lifecycle._onDisconnect();
    expect(crossingCount(runtime.snapshot(), 0)).toBe(0);
    expect(persistence.seal).not.toHaveBeenCalled();

    lifecycle._onEnter({ replay: false });
    runtime.onSession(raceSession(456));
    await settle();
    publish.mockClear();
    runtime.onFrame(frame({ sessionTime: 100, laps: [4] }));
    runtime.onFrame(frame({ sessionTime: 190, laps: [5] }));
    expect(crossingCount(runtime.snapshot(), 0)).toBe(0);
    expect(publish).not.toHaveBeenCalled();
    expect(persistence.save).not.toHaveBeenCalled();
    runtime.dispose();
  });

  it('does not process or persist frames while Gantry is disabled', () => {
    const metrics = newMetrics();
    const persistence = newPersistence();
    const runtime = new LapHistoryRuntime(
      new ChannelBus(),
      createSessionLifecycle(),
      metrics,
      persistence
    );
    runtime.onSession(raceSession());
    runtime.updateEnabled(false);

    runtime.onFrame(frame({ sessionTime: 100, laps: [4] }));
    runtime.onFrame(frame({ sessionTime: 190, laps: [5] }));

    expect(metrics.markStart).not.toHaveBeenCalled();
    expect(persistence.save).not.toHaveBeenCalled();
    expect(crossingCount(runtime.snapshot(), 0)).toBe(0);
  });

  it('records, publishes, and persists with zero channel subscribers', async () => {
    const bus = new ChannelBus();
    const publish = vi.spyOn(bus, 'publish');
    const metrics = newMetrics();
    const persistence = newPersistence();
    const runtime = new LapHistoryRuntime(
      bus,
      createSessionLifecycle(),
      metrics,
      persistence
    );

    // Regression guard: recording must not be gated on channel demand, so the
    // Gantry window can be closed for the whole race.
    expect(bus.subscriberCount('lap-history.snapshot')).toBe(0);

    runtime.onSession(raceSession());
    await settle();
    runtime.onFrame(frame({ sessionTime: 100, laps: [4] }));
    runtime.onFrame(frame({ sessionTime: 190, laps: [5] }));

    expect(bus.subscriberCount('lap-history.snapshot')).toBe(0);
    expect(crossingCount(runtime.snapshot(), 0)).toBe(1);
    expect(publish).toHaveBeenCalledWith(
      'lap-history.snapshot',
      runtime.snapshot()
    );
    expect(persistence.save).toHaveBeenCalledWith('123', runtime.snapshot());
    expect(metrics.markStart).toHaveBeenCalledWith('lapHistoryProcessing');
    expect(metrics.markEnd).toHaveBeenCalledWith('lapHistoryProcessing');
    expect(metrics.markStart).toHaveBeenCalledWith('lapHistoryPublication');
    expect(metrics.markEnd).toHaveBeenCalledWith('lapHistoryPublication');
  });

  it('resends the recorded race when a window resubscribes after the last lap', async () => {
    const bus = new ChannelBus();
    const metrics = newMetrics();
    const runtime = new LapHistoryRuntime(
      bus,
      createSessionLifecycle(),
      metrics,
      newPersistence()
    );

    runtime.onSession(raceSession());
    await settle();
    runtime.onFrame(frame({ sessionTime: 100, laps: [4] }));
    runtime.onFrame(frame({ sessionTime: 190, laps: [5] }));
    expect(crossingCount(runtime.snapshot(), 0)).toBe(1);

    const delivered: unknown[] = [];
    const window = {
      id: 1,
      isDestroyed: () => false,
      isVisible: () => true,
      send: (_channel: string, _name: string, payload: unknown) =>
        delivered.push(payload),
    };

    // The Gantry shows the Lap Graph tab, then the user switches away. The bus
    // drops its cached snapshot once the last subscriber goes.
    bus.subscribe(window, 'lap-history.snapshot');
    bus.unsubscribe(window.id, 'lap-history.snapshot');
    delivered.length = 0;

    // The race is over, so no further lap will ever be completed and nothing
    // would publish again. Coming back to the tab must still show the race.
    bus.subscribe(window, 'lap-history.snapshot');

    expect(delivered).toHaveLength(1);
    expect(delivered[0]).toBe(runtime.snapshot());
  });

  it('does not resend an empty history to a new subscriber', async () => {
    const bus = new ChannelBus();
    const runtime = new LapHistoryRuntime(
      bus,
      createSessionLifecycle(),
      newMetrics(),
      newPersistence()
    );

    runtime.onSession(raceSession());
    await settle();

    const delivered: unknown[] = [];
    const window = {
      id: 2,
      isDestroyed: () => false,
      isVisible: () => true,
      send: (_channel: string, _name: string, payload: unknown) =>
        delivered.push(payload),
    };
    bus.subscribe(window, 'lap-history.snapshot');

    expect(delivered).toHaveLength(0);
    void runtime;
  });

  it('publishes only when the snapshot version moves', async () => {
    const bus = new ChannelBus();
    const publish = vi.spyOn(bus, 'publish');
    const runtime = new LapHistoryRuntime(
      bus,
      createSessionLifecycle(),
      newMetrics(),
      newPersistence()
    );
    runtime.onSession(raceSession());
    await settle();
    runtime.onFrame(frame({ sessionTime: 100, laps: [4] }));
    publish.mockClear();

    // Same lap, nothing recorded, nothing to send.
    runtime.onFrame(frame({ sessionTime: 110, laps: [4] }));
    runtime.onFrame(frame({ sessionTime: 120, laps: [4] }));
    expect(publish).not.toHaveBeenCalled();

    runtime.onFrame(frame({ sessionTime: 190, laps: [5] }));
    expect(publish).toHaveBeenCalledTimes(1);
  });

  it('never persists an empty snapshot', async () => {
    const persistence = newPersistence();
    const runtime = new LapHistoryRuntime(
      new ChannelBus(),
      createSessionLifecycle(),
      newMetrics(),
      persistence
    );
    runtime.onSession(raceSession());
    await settle();

    // The first frame rebaselines and bumps the version, but records nothing.
    runtime.onFrame(frame({ sessionTime: 100, laps: [4] }));

    expect(persistence.save).not.toHaveBeenCalled();
  });

  it('reloads persisted history when the session id changes', async () => {
    const bus = new ChannelBus();
    const publish = vi.spyOn(bus, 'publish');
    const persistence = newPersistence({
      sessionNums: [0],
      apply: (target) => {
        writeCrossing(target, 2, 11, 990);
        return true;
      },
    });
    const runtime = new LapHistoryRuntime(
      bus,
      createSessionLifecycle(),
      newMetrics(),
      persistence
    );

    runtime.onSession(raceSession(456));
    expect(persistence.load).toHaveBeenCalledWith('456');
    await settle();

    runtime.onFrame(frame({ sessionTime: 1000, laps: [4] }));

    const snapshot = runtime.snapshot();
    expect(crossingCount(snapshot, 2)).toBe(1);
    expect(snapshot.lap[2 * snapshot.capacity]).toBe(11);
    expect(snapshot.sessionTime[2 * snapshot.capacity]).toBe(990);
    // The live session number survives the restore.
    expect(snapshot.sessionNum).toBe(0);
    expect(publish).toHaveBeenCalledWith('lap-history.snapshot', snapshot);
  });

  it('keeps recording on top of restored history', async () => {
    const persistence = newPersistence({
      sessionNums: [0],
      apply: (target) => {
        writeCrossing(target, 0, 3, 270);
        return true;
      },
    });
    const runtime = new LapHistoryRuntime(
      new ChannelBus(),
      createSessionLifecycle(),
      newMetrics(),
      persistence
    );

    runtime.onSession(raceSession());
    await settle();
    runtime.onFrame(frame({ sessionTime: 1000, laps: [4] }));
    runtime.onFrame(frame({ sessionTime: 1090, laps: [5] }));

    const snapshot = runtime.snapshot();
    expect(crossingCount(snapshot, 0)).toBe(2);
    expect(snapshot.lap[0]).toBe(3);
    expect(snapshot.lap[1]).toBe(4);
  });

  it('ignores stored history recorded in a different session number', async () => {
    const persistence = newPersistence({
      sessionNums: [1],
      apply: (target) => {
        writeCrossing(target, 0, 3, 270);
        return true;
      },
    });
    const runtime = new LapHistoryRuntime(
      new ChannelBus(),
      createSessionLifecycle(),
      newMetrics(),
      persistence
    );

    runtime.onSession(raceSession());
    await settle();
    runtime.onFrame(frame({ sessionNum: 2, sessionTime: 100, laps: [4] }));

    expect(crossingCount(runtime.snapshot(), 0)).toBe(0);
  });

  it('lets live crossings win over a slow disk read', async () => {
    const apply = vi.fn(() => true);
    const persistence = newPersistence({ sessionNums: [0], apply });
    const runtime = new LapHistoryRuntime(
      new ChannelBus(),
      createSessionLifecycle(),
      newMetrics(),
      persistence
    );

    runtime.onSession(raceSession());
    // Frames arrive and record before the read resolves.
    runtime.onFrame(frame({ sessionTime: 100, laps: [4] }));
    runtime.onFrame(frame({ sessionTime: 190, laps: [5] }));
    await settle();
    runtime.onFrame(frame({ sessionTime: 280, laps: [6] }));

    expect(apply).not.toHaveBeenCalled();
    expect(crossingCount(runtime.snapshot(), 0)).toBe(2);
  });

  it('drops a stored read that resolves after a newer session started', async () => {
    const apply = vi.fn(() => true);
    let resolveFirst: (value: StoredLapHistory | null) => void = () => {
      /* replaced below */
    };
    const persistence: LapHistoryPersistence = {
      save: vi.fn(),
      seal: vi.fn(),
      load: vi.fn((sessionId: string) =>
        sessionId === '111'
          ? new Promise<StoredLapHistory | null>((resolve) => {
              resolveFirst = resolve;
            })
          : Promise.resolve(null)
      ),
    };
    const runtime = new LapHistoryRuntime(
      new ChannelBus(),
      createSessionLifecycle(),
      newMetrics(),
      persistence
    );

    runtime.onSession(raceSession(111));
    runtime.onSession(raceSession(222));
    resolveFirst({ sessionNums: [0], apply });
    await settle();
    runtime.onFrame(frame({ sessionTime: 100, laps: [4] }));

    expect(apply).not.toHaveBeenCalled();
    expect(runtime.getCurrentSessionId()).toBe('222');
  });

  it('does not persist while a read for the same session is still in flight', () => {
    const persistence: LapHistoryPersistence = {
      save: vi.fn(),
      seal: vi.fn(),
      load: vi.fn(() => new Promise<StoredLapHistory | null>(() => undefined)),
    };
    const runtime = new LapHistoryRuntime(
      new ChannelBus(),
      createSessionLifecycle(),
      newMetrics(),
      persistence
    );

    runtime.onSession(raceSession());
    runtime.onFrame(frame({ sessionTime: 100, laps: [4] }));
    runtime.onFrame(frame({ sessionTime: 190, laps: [5] }));

    expect(crossingCount(runtime.snapshot(), 0)).toBe(1);
    expect(persistence.save).not.toHaveBeenCalled();
  });

  it('publishes tape crossings without saving or sealing them', async () => {
    const lifecycle = createSessionLifecycle();
    const persistence = newPersistence();
    const bus = new ChannelBus();
    const publish = vi.spyOn(bus, 'publish');
    const runtime = new LapHistoryRuntime(
      bus,
      lifecycle,
      newMetrics(),
      persistence
    );
    lifecycle._onEnter({ replay: true });
    runtime.onSession(raceSession());
    await settle();
    runtime.onFrame(frame({ sessionTime: 100, laps: [4] }));
    runtime.onFrame(frame({ sessionTime: 190, laps: [5] }));
    expect(crossingCount(runtime.snapshot(), 0)).toBe(1);
    expect(publish).toHaveBeenCalledWith(
      'lap-history.snapshot',
      runtime.snapshot()
    );
    expect(persistence.load).not.toHaveBeenCalled();
    expect(persistence.save).not.toHaveBeenCalled();
    lifecycle._onTelemetry(frame({ sessionNum: 1, laps: [5] }));
    lifecycle._onTelemetry(frame({ sessionNum: 2, laps: [5] }));
    lifecycle._onDisconnect();
    expect(persistence.seal).not.toHaveBeenCalled();
    expect(crossingCount(runtime.snapshot(), 0)).toBe(0);

    lifecycle._onEnter({ replay: false });
    runtime.onSession(raceSession());
    await settle();
    runtime.onFrame(frame({ sessionTime: 100, laps: [4] }));
    runtime.onFrame(frame({ sessionTime: 190, laps: [5] }));
    expect(crossingCount(runtime.snapshot(), 0)).toBe(1);
  });

  it('clears the session id and recorded laps on disconnect', async () => {
    const lifecycle = createSessionLifecycle();
    const runtime = new LapHistoryRuntime(
      new ChannelBus(),
      lifecycle,
      newMetrics(),
      newPersistence()
    );
    runtime.onSession(raceSession(555));
    await settle();
    runtime.onFrame(frame({ sessionTime: 100, laps: [4] }));
    runtime.onFrame(frame({ sessionTime: 190, laps: [5] }));
    expect(runtime.getCurrentSessionId()).toBe('555');

    lifecycle._onDisconnect();

    expect(runtime.getCurrentSessionId()).toBe('');
    expect(crossingCount(runtime.snapshot(), 0)).toBe(0);
  });

  it('re-baselines when the Gantry is enabled mid-session', async () => {
    const runtime = new LapHistoryRuntime(
      new ChannelBus(),
      createSessionLifecycle(),
      newMetrics(),
      newPersistence()
    );
    runtime.onSession(raceSession());
    await settle();
    runtime.updateEnabled(false);
    runtime.onFrame(frame({ sessionTime: 100, laps: [4] }));

    runtime.updateEnabled(true);
    // Lap 9 is the first seen since enabling, so it only sets the baseline.
    runtime.onFrame(frame({ sessionTime: 900, laps: [9] }));
    expect(crossingCount(runtime.snapshot(), 0)).toBe(0);

    runtime.onFrame(frame({ sessionTime: 990, laps: [10] }));
    expect(crossingCount(runtime.snapshot(), 0)).toBe(1);
    expect(runtime.snapshot().lap[0]).toBe(9);
  });

  it('keeps recorded laps but records no false crossing after a pause', async () => {
    const runtime = new LapHistoryRuntime(
      new ChannelBus(),
      createSessionLifecycle(),
      newMetrics(),
      newPersistence()
    );
    runtime.onSession(raceSession());
    await settle();
    runtime.onFrame(frame({ sessionTime: 100, laps: [3] }));
    runtime.onFrame(frame({ sessionTime: 190, laps: [4] }));
    expect(crossingCount(runtime.snapshot(), 0)).toBe(1);

    // Recording stops while the car runs laps 4 to 8.
    runtime.updateEnabled(false);
    runtime.updateEnabled(true);
    runtime.onFrame(frame({ sessionTime: 900, laps: [9] }));
    expect(crossingCount(runtime.snapshot(), 0)).toBe(1);

    runtime.onFrame(frame({ sessionTime: 990, laps: [10] }));
    expect(crossingCount(runtime.snapshot(), 0)).toBe(2);
    expect(runtime.snapshot().lap[1]).toBe(9);
    expect(runtime.snapshot().sessionTime[1]).toBe(990);
  });

  it('disposes lifecycle subscriptions so later events no longer reach it', async () => {
    const lifecycle = createSessionLifecycle();
    const runtime = new LapHistoryRuntime(
      new ChannelBus(),
      lifecycle,
      newMetrics(),
      newPersistence()
    );
    runtime.onSession(raceSession(42));
    await settle();
    expect(runtime.getCurrentSessionId()).toBe('42');

    runtime.dispose();
    lifecycle._onDisconnect();

    expect(runtime.getCurrentSessionId()).toBe('42');
  });
  it('seals the finished session before the next one reuses the buffers', async () => {
    const lifecycle = createSessionLifecycle();
    const persistence = newPersistence();
    const runtime = new LapHistoryRuntime(
      new ChannelBus(),
      lifecycle,
      newMetrics(),
      persistence
    );
    runtime.onSession(raceSession());
    await settle();
    lifecycle._onTelemetry(frame({ sessionNum: 1, laps: [4] }));
    runtime.onFrame(frame({ sessionNum: 1, sessionTime: 100, laps: [4] }));
    runtime.onFrame(frame({ sessionNum: 1, sessionTime: 190, laps: [5] }));

    const sealed: { sessionNum: number | null; count: number }[] = [];
    persistence.seal.mockImplementation((_id, snapshot) => {
      sealed.push({
        sessionNum: snapshot.sessionNum,
        count: crossingCount(snapshot, 0),
      });
    });
    lifecycle._onTelemetry(frame({ sessionNum: 2, laps: [5] }));

    // Captured before the reset, so qualifying is still in the buffers.
    expect(sealed).toEqual([{ sessionNum: 1, count: 1 }]);
    expect(persistence.seal.mock.calls[0][0]).toBe('123');
    expect(crossingCount(runtime.snapshot(), 0)).toBe(0);
  });

  it('seals the session on disconnect', async () => {
    const lifecycle = createSessionLifecycle();
    const persistence = newPersistence();
    const runtime = new LapHistoryRuntime(
      new ChannelBus(),
      lifecycle,
      newMetrics(),
      persistence
    );
    runtime.onSession(raceSession());
    await settle();
    runtime.onFrame(frame({ sessionTime: 100, laps: [4] }));
    runtime.onFrame(frame({ sessionTime: 190, laps: [5] }));

    lifecycle._onDisconnect();

    expect(persistence.seal).toHaveBeenCalledTimes(1);
  });

  it('does not seal an empty session or one still being restored', async () => {
    const lifecycle = createSessionLifecycle();
    const persistence: LapHistoryPersistence = {
      save: vi.fn(),
      seal: vi.fn(),
      load: vi.fn(() => new Promise<StoredLapHistory | null>(() => undefined)),
    };
    const runtime = new LapHistoryRuntime(
      new ChannelBus(),
      lifecycle,
      newMetrics(),
      persistence
    );
    runtime.onSession(raceSession());
    runtime.onFrame(frame({ sessionTime: 100, laps: [4] }));
    runtime.onFrame(frame({ sessionTime: 190, laps: [5] }));

    lifecycle._onDisconnect();

    expect(persistence.seal).not.toHaveBeenCalled();
  });

  it('pauses recording while a replay file is loaded and re-baselines after', async () => {
    const persistence = newPersistence();
    const metrics = newMetrics();
    const runtime = new LapHistoryRuntime(
      new ChannelBus(),
      createSessionLifecycle(),
      metrics,
      persistence
    );
    runtime.onSession(raceSession());
    await settle();

    runtime.updateReplayPaused(true);
    runtime.onFrame(frame({ sessionTime: 100, laps: [4] }));
    runtime.onFrame(frame({ sessionTime: 190, laps: [5] }));
    expect(metrics.markStart).not.toHaveBeenCalled();
    expect(crossingCount(runtime.snapshot(), 0)).toBe(0);
    expect(persistence.save).not.toHaveBeenCalled();

    runtime.updateReplayPaused(false);
    // First frame after the pause only sets the baseline.
    runtime.onFrame(frame({ sessionTime: 900, laps: [9] }));
    expect(crossingCount(runtime.snapshot(), 0)).toBe(0);
    runtime.onFrame(frame({ sessionTime: 990, laps: [10] }));
    expect(crossingCount(runtime.snapshot(), 0)).toBe(1);
  });
});
