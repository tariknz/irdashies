import { describe, expect, it, vi } from 'vitest';
import type { Session, Telemetry } from '@irdashies/types';
import { ChannelBus } from '../bridge/channelBridge';
import { createSessionLifecycle } from '../sessionLifecycle';
import { IncidentRuntime } from './incidentRuntime';
import { IncidentType } from '../../types/raceControl';
import { TrackLocation, SessionState } from '../../types/irSdk/enums';

const raceSession = (): Session =>
  ({
    WeekendInfo: { TrackLength: '5.000 km', SubSessionID: 123 },
    SessionInfo: { Sessions: [{ SessionNum: 0, SessionType: 'Race' }] },
    DriverInfo: {
      Drivers: [
        {
          CarIdx: 0,
          UserName: 'Test',
          CarNumber: '99',
          TeamName: '',
          CarIsPaceCar: 0,
        },
      ],
    },
  }) as unknown as Session;

const frame = (overrides: Record<string, unknown> = {}): Telemetry =>
  ({
    SessionTime: { value: [100] },
    SessionNum: { value: [0] },
    SessionState: { value: [SessionState.Racing] },
    ReplayFrameNum: { value: [6000] },
    CarIdxLapDistPct: { value: [0.5] },
    CarIdxLap: { value: [3] },
    CarIdxTrackSurface: { value: [TrackLocation.OnTrack] },
    CarIdxSessionFlags: { value: [0] },
    CarIdxOnPitRoad: { value: [false] },
    ...overrides,
  }) as unknown as Telemetry;

// Frame step for the pit-entry sequences below. These run on the shipped
// defaults, so three frames must span more than pitEntryDurationSeconds (0.6s).
const PIT_STEP = 0.4;

const newMetrics = () => ({ markStart: vi.fn(), markEnd: vi.fn() });

describe('IncidentRuntime', () => {
  it('holds local demand for Relative only while Gantry is enabled', () => {
    const bus = new ChannelBus();
    const runtime = new IncidentRuntime(
      bus,
      createSessionLifecycle(),
      newMetrics(),
      { save: vi.fn() }
    );
    const count = () => bus.subscriberCount('reference-laps.snapshot');
    expect(count()).toBe(1);
    runtime.updateEnabled(false);
    expect(count()).toBe(0);
    runtime.updateEnabled(true);
    expect(count()).toBe(1);
    runtime.dispose();
    expect(count()).toBe(0);
  });

  it('keeps incidents through a seek and clears them on going live in an earlier phase', () => {
    const lifecycle = createSessionLifecycle();
    const bus = new ChannelBus();
    const publish = vi.spyOn(bus, 'publish');
    const runtime = new IncidentRuntime(bus, lifecycle, newMetrics(), {
      save: vi.fn(),
    });
    const session = raceSession();
    session.WeekendInfo.SubSessionID = 0;
    lifecycle._onEnter({ replay: false });
    runtime.onSession(session);
    const tick = (
      num: number,
      time: number,
      pit: boolean,
      watching = false
    ) => {
      const sample = frame({
        SessionNum: { value: [num] },
        SessionTime: { value: [time] },
        CarIdxOnPitRoad: { value: [pit] },
        IsReplayPlaying: { value: [watching] },
      });
      lifecycle._onTelemetry(sample);
      runtime.onFrame(sample);
    };
    tick(2, 100, false);
    tick(2, 101, true);
    tick(2, 102, true);
    const id = runtime.getCurrentSessionId();
    const race = runtime.getTemporaryIncidents();
    expect(race).toHaveLength(1);
    tick(0, 200, false, true);
    tick(0, 201, true, true);
    tick(0, 202, true, true);
    tick(0, 202, true, false);
    tick(2, 103, true);
    expect(runtime.getCurrentSessionId()).toBe(id);
    expect(runtime.getTemporaryIncidents()).toEqual(race);

    runtime.onSession(session);
    tick(0, 0, false, true);
    tick(0, 1, false);
    expect(runtime.getCurrentSessionId()).not.toBe(id);
    expect(publish).toHaveBeenCalledWith(
      'raceControl.sessionId',
      runtime.getCurrentSessionId()
    );
    expect(runtime.getTemporaryIncidents()).toEqual([]);
    tick(0, 2, true);
    tick(0, 3, true);
    expect(runtime.getTemporaryIncidents().map((i) => i.sessionNum)).toEqual([
      0,
    ]);
  });

  it('records incidents from the first spectated phase of a different weekend', () => {
    const lifecycle = createSessionLifecycle();
    const runtime = new IncidentRuntime(
      new ChannelBus(),
      lifecycle,
      newMetrics(),
      { save: vi.fn() }
    );
    const session = raceSession();
    session.WeekendInfo.SubSessionID = 0;
    runtime.onSession(session);
    const tick = (num: number, time: number, pit: boolean) => {
      const sample = frame({
        SessionNum: { value: [num] },
        SessionTime: { value: [time] },
        IsReplayPlaying: { value: [true] },
        CarIdxOnPitRoad: { value: [pit] },
      });
      lifecycle._onTelemetry(sample);
      runtime.onFrame(sample);
    };
    tick(2, 100, false);
    session.WeekendInfo.SessionID = 42;
    runtime.onSession(session);
    tick(0, 0, false);
    tick(0, 1, true);
    tick(0, 2, true);
    expect(runtime.getTemporaryIncidents().map((i) => i.sessionNum)).toEqual([
      0,
    ]);
  });

  it('serves only the current zero-ID event when Gantry opens mid-session', () => {
    const lifecycle = createSessionLifecycle();
    const bus = new ChannelBus();
    const publish = vi.spyOn(bus, 'publish');
    const persistence = { save: vi.fn() };
    const runtime = new IncidentRuntime(
      bus,
      lifecycle,
      newMetrics(),
      persistence
    );
    const session = raceSession();
    session.WeekendInfo.SubSessionID = 0;
    const pitEntry = (num: number) => {
      runtime.onSession(session);
      const SessionNum = { value: [num] };
      const first = frame({ SessionNum });
      lifecycle._onTelemetry(first);
      runtime.onFrame(first);
      for (let i = 1; i <= 3; i++) {
        runtime.onFrame(
          frame({
            SessionNum,
            CarIdxOnPitRoad: { value: [true] },
            SessionTime: { value: [100 + i * PIT_STEP] },
          })
        );
      }
    };
    lifecycle._onEnter({ replay: false });
    pitEntry(0);
    const first = runtime.getCurrentSessionId();
    pitEntry(1);
    pitEntry(2);
    expect(runtime.getCurrentSessionId()).toBe(first);
    expect(runtime.getTemporaryIncidents().map((i) => i.sessionNum)).toEqual([
      0, 1, 2,
    ]);
    pitEntry(0);
    const second = runtime.getCurrentSessionId();
    expect(second).not.toBe(first);
    expect(publish).toHaveBeenCalledWith('raceControl.sessionId', second);
    expect(runtime.getTemporaryIncidents().map((i) => i.sessionNum)).toEqual([
      0,
    ]);
    lifecycle._onDisconnect();
    expect(runtime.getTemporaryIncidents()).toEqual([]);
    lifecycle._onEnter({ replay: false });
    pitEntry(0);
    expect(runtime.getCurrentSessionId()).not.toBe(second);
    expect(runtime.getTemporaryIncidents()).toHaveLength(1);
    runtime.clearTemporaryIncidents();
    expect(runtime.getTemporaryIncidents()).toEqual([]);

    // A recording may contain a genuine ID but must never write to it.
    lifecycle._onDisconnect();
    lifecycle._onEnter({ replay: true });
    session.WeekendInfo.SubSessionID = 123;
    pitEntry(0);
    expect(runtime.getTemporaryIncidents()).toEqual([]);
    expect(persistence.save).not.toHaveBeenCalled();
  });

  it('does not process or persist frames while Gantry is disabled', () => {
    const bus = new ChannelBus();
    const metrics = newMetrics();
    const persistence = { save: vi.fn() };
    const runtime = new IncidentRuntime(
      bus,
      createSessionLifecycle(),
      metrics,
      persistence
    );
    runtime.onSession(raceSession());
    runtime.updateEnabled(false);

    runtime.onFrame(frame());

    expect(metrics.markStart).not.toHaveBeenCalled();
    expect(persistence.save).not.toHaveBeenCalled();
  });

  it.each(['Gantry enable', 'replay pause'] as const)(
    'keeps a confirmed finish across a %s toggle',
    (toggle) => {
      const persistence = { save: vi.fn() };
      const runtime = new IncidentRuntime(
        new ChannelBus(),
        createSessionLifecycle(),
        newMetrics(),
        persistence
      );
      runtime.onSession(raceSession());

      let progress = 3.985;
      for (let tick = 0; tick < 200; tick++) {
        if (tick === 50) {
          // The leader has crossed the line and is still at race speed.
          if (toggle === 'Gantry enable') {
            runtime.updateEnabled(false);
            runtime.updateEnabled(true);
          } else {
            runtime.updateReplayPaused(true);
            runtime.updateReplayPaused(false);
          }
        }
        const speedKmh = Math.max(0, 120 - Math.max(0, tick - 60) * 1.5);
        progress += speedKmh / 3.6 / 20 / 5000;
        const lap = Math.floor(progress);
        runtime.onFrame(
          frame({
            SessionTime: { value: [100 + tick / 20] },
            SessionState: {
              value: [tick < 10 ? SessionState.Racing : SessionState.Checkered],
            },
            CarIdxLap: { value: [lap + 1] },
            CarIdxLapCompleted: { value: [lap] },
            CarIdxLapDistPct: { value: [progress - lap] },
            CarIdxPosition: { value: [1] },
          })
        );
      }

      expect(persistence.save).not.toHaveBeenCalled();
    }
  );

  it('detects, publishes, and persists incidents even with zero channel subscribers', () => {
    const bus = new ChannelBus();
    const publish = vi.spyOn(bus, 'publish');
    const metrics = newMetrics();
    const persistence = { save: vi.fn() };
    const runtime = new IncidentRuntime(
      bus,
      createSessionLifecycle(),
      metrics,
      persistence
    );

    // Regression guard: unlike FuelProjectionRuntime, there must be no
    // subscriber gate — the ChannelBus has zero subscribers throughout.
    expect(bus.subscriberCount('raceControl.incidents')).toBe(0);

    runtime.onSession(raceSession());
    runtime.onFrame(frame({ CarIdxOnPitRoad: { value: [false] } }));
    for (let i = 0; i < 3; i++) {
      runtime.onFrame(
        frame({
          CarIdxOnPitRoad: { value: [true] },
          SessionTime: { value: [100 + (i + 1) * PIT_STEP] },
        })
      );
    }

    expect(bus.subscriberCount('raceControl.incidents')).toBe(0);
    expect(publish).toHaveBeenCalledWith(
      'raceControl.incidents',
      expect.objectContaining({ type: IncidentType.PitEntry })
    );
    expect(persistence.save).toHaveBeenCalledWith(
      '123',
      expect.objectContaining({ type: IncidentType.PitEntry })
    );
    expect(metrics.markStart).toHaveBeenCalledWith('incidentProcessing');
    expect(metrics.markEnd).toHaveBeenCalledWith('incidentProcessing');
    expect(metrics.markStart).toHaveBeenCalledWith('incidentPublication');
    expect(metrics.markEnd).toHaveBeenCalledWith('incidentPublication');
  });

  it('pauses detection while a replay file is loaded and resumes after', () => {
    const bus = new ChannelBus();
    const publish = vi.spyOn(bus, 'publish');
    const metrics = newMetrics();
    const persistence = { save: vi.fn() };
    const runtime = new IncidentRuntime(
      bus,
      createSessionLifecycle(),
      metrics,
      persistence
    );
    runtime.onSession(raceSession());
    const pitEntry = (start: number) => {
      runtime.onFrame(
        frame({
          CarIdxOnPitRoad: { value: [false] },
          SessionTime: { value: [start] },
        })
      );
      for (let i = 0; i < 3; i++) {
        runtime.onFrame(
          frame({
            CarIdxOnPitRoad: { value: [true] },
            SessionTime: { value: [start + (i + 1) * PIT_STEP] },
          })
        );
      }
    };

    runtime.updateReplayPaused(true);
    pitEntry(100);
    expect(metrics.markStart).not.toHaveBeenCalled();
    expect(persistence.save).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalledWith(
      'raceControl.incidents',
      expect.anything()
    );

    runtime.updateReplayPaused(false);
    pitEntry(200);
    expect(persistence.save).toHaveBeenCalledWith(
      '123',
      expect.objectContaining({ type: IncidentType.PitEntry })
    );
  });

  it('clears a stale session id and does not persist when session data omits it', () => {
    const bus = new ChannelBus();
    const publish = vi.spyOn(bus, 'publish');
    const persistence = { save: vi.fn() };
    const runtime = new IncidentRuntime(
      bus,
      createSessionLifecycle(),
      newMetrics(),
      persistence
    );
    const session = raceSession();
    runtime.onSession(session);
    expect(runtime.getCurrentSessionId()).toBe('123');
    if (session.WeekendInfo) {
      delete (session.WeekendInfo as { SubSessionID?: number }).SubSessionID;
    }

    runtime.onSession(session);
    expect(runtime.getCurrentSessionId()).toBe('');
    expect(publish).toHaveBeenCalledWith('raceControl.sessionId', '');
    runtime.onFrame(frame());
    for (let i = 0; i < 3; i++) {
      runtime.onFrame(
        frame({
          CarIdxOnPitRoad: { value: [true] },
          SessionTime: { value: [100 + (i + 1) * PIT_STEP] },
        })
      );
    }

    expect(publish).toHaveBeenCalledWith(
      'raceControl.incidents',
      expect.objectContaining({ type: IncidentType.PitEntry })
    );
    expect(persistence.save).not.toHaveBeenCalled();
  });

  it('tracks the current session id and notifies listeners when it changes', () => {
    const bus = new ChannelBus();
    const metrics = newMetrics();
    const persistence = { save: vi.fn() };
    const runtime = new IncidentRuntime(
      bus,
      createSessionLifecycle(),
      metrics,
      persistence
    );
    const onChange = vi.fn();
    runtime.onSessionIdChanged(onChange);

    expect(runtime.getCurrentSessionId()).toBe('');

    runtime.onSession({
      WeekendInfo: { SubSessionID: 123 },
    } as unknown as Session);

    expect(runtime.getCurrentSessionId()).toBe('123');
    expect(onChange).toHaveBeenCalledWith('123');
  });

  it('resets its session id on lifecycle disconnect', () => {
    const bus = new ChannelBus();
    const metrics = newMetrics();
    const persistence = { save: vi.fn() };
    const lifecycle = createSessionLifecycle();
    const runtime = new IncidentRuntime(bus, lifecycle, metrics, persistence);

    runtime.onSession({
      WeekendInfo: { SubSessionID: 555 },
    } as unknown as Session);
    expect(runtime.getCurrentSessionId()).toBe('555');

    lifecycle._onDisconnect();
    expect(runtime.getCurrentSessionId()).toBe('');
  });

  it('publishes the session id so a Gantry opened mid-session can reload', () => {
    const bus = new ChannelBus();
    const publish = vi.spyOn(bus, 'publish');
    const metrics = newMetrics();
    const persistence = { save: vi.fn() };
    const lifecycle = createSessionLifecycle();
    const runtime = new IncidentRuntime(bus, lifecycle, metrics, persistence);

    runtime.onSession({
      WeekendInfo: { SubSessionID: 777 },
    } as unknown as Session);
    expect(publish).toHaveBeenCalledWith('raceControl.sessionId', '777');

    // Republishing an unchanged id would make the renderer drop and reload the
    // list on every session YAML tick.
    publish.mockClear();
    runtime.onSession({
      WeekendInfo: { SubSessionID: 777 },
    } as unknown as Session);
    expect(publish).not.toHaveBeenCalledWith(
      'raceControl.sessionId',
      expect.anything()
    );

    lifecycle._onDisconnect();
    expect(publish).toHaveBeenCalledWith('raceControl.sessionId', '');
  });

  it('disposes lifecycle subscriptions so later events no longer reach the processor', () => {
    const bus = new ChannelBus();
    const metrics = newMetrics();
    const persistence = { save: vi.fn() };
    const lifecycle = createSessionLifecycle();
    const runtime = new IncidentRuntime(bus, lifecycle, metrics, persistence);

    runtime.onSession({
      WeekendInfo: { SubSessionID: 42 },
    } as unknown as Session);
    expect(runtime.getCurrentSessionId()).toBe('42');

    runtime.dispose();
    lifecycle._onDisconnect();

    // The disconnect subscription was torn down, so the runtime's own
    // disconnect handler (which clears currentSessionId) must not have run.
    expect(runtime.getCurrentSessionId()).toBe('42');
  });
});
