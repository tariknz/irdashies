import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { Session } from '@irdashies/types';
import { toTelemetry, type ReplayFixture } from '../../testing/replayFixture';
import { SessionState, TrackLocation } from '../../types/irSdk/enums';
import { CHANNEL_DELIVERY, ChannelBus } from '../bridge/channelBus';
import { createSessionLifecycle } from '../sessionLifecycle';
import { createDefaultProcessorHost } from './processorRegistry';

const { OnTrack, InPitStall, ApproachingPits } = TrackLocation;
const session = {
  SessionInfo: {
    Sessions: [
      { SessionNum: 0, SessionType: 'Practice' },
      { SessionNum: 1, SessionType: 'Race' },
    ],
  },
} as Session;

// Drive the same lifecycle and host callbacks as the iRacing tape bridge.
// SessionTick schedules processors independently of the replay's SessionTime.
function startReplay() {
  vi.useFakeTimers();
  const bus = new ChannelBus();
  const lifecycle = createSessionLifecycle();
  const host = createDefaultProcessorHost({
    bus,
    lifecycle,
    aggregateReplay: true,
    metrics: { markStart: vi.fn(), markEnd: vi.fn() },
    referenceLapPersistence: { load: () => null, save: vi.fn() },
    logError: (_, error) => {
      throw error;
    },
  });
  onTestFinished(() => {
    host.dispose();
    bus.dispose();
    vi.useRealTimers();
  });

  let visible = true;
  const send = vi.fn();
  const target = {
    id: 1,
    isDestroyed: () => false,
    isVisible: () => visible,
    send,
  };
  bus.subscribe(target, 'standings.snapshot');
  bus.subscribe(target, 'lap-times.snapshot');
  const enter = () => {
    lifecycle._onEnter({ replay: true });
    lifecycle._onSession(session);
    host.onSession(session);
  };
  enter();

  return {
    enter,
    disconnect: () => lifecycle._onDisconnect(),
    standings: () => host.snapshot('standings.snapshot'),
    timing: () => host.snapshot('lap-times.snapshot'),
    send,
    setVisible(value: boolean) {
      visible = value;
      if (visible) bus.rendererBecameVisible(target.id);
      else bus.rendererBecameHidden(target.id);
    },
    frame(
      time: number,
      data: ReplayFixture['frames'][number],
      tick = time * 60
    ) {
      const frame = toTelemetry({
        SessionTick: tick,
        SessionTime: time,
        SessionNum: 1,
        SessionState: SessionState.Racing,
        ...data,
      });
      lifecycle._onTelemetry(frame);
      host.onFrame(frame);
    },
  };
}

const lap = (completed: number, lastTime: number, pitted = false) => ({
  CarIdxLap: [completed + 1],
  CarIdxLapCompleted: [completed],
  CarIdxLastLapTime: [lastTime],
  CarIdxTrackSurface: [pitted ? InPitStall : OnTrack],
  CarIdxOnPitRoad: [pitted],
});

describe('telemetry replay through the default processor host', () => {
  it('rebuilds lap and pit history after a hidden rewind and delivers it on show', () => {
    const replay = startReplay();
    replay.frame(360, lap(4, 90));
    replay.frame(451, lap(5, 91, true));
    expect(replay.timing()?.lapTimeHistory).toEqual([[91]]);
    expect(replay.standings()?.lastPitLap).toEqual([6]);

    replay.setVisible(false);
    replay.send.mockClear();
    replay.frame(90, lap(1, 90));
    replay.frame(178, lap(2, 88));
    vi.runAllTimers();
    expect(replay.send).not.toHaveBeenCalled();

    replay.setVisible(true);
    expect(replay.send).toHaveBeenCalledTimes(2);
    expect(replay.send).toHaveBeenCalledWith(
      CHANNEL_DELIVERY,
      'lap-times.snapshot',
      expect.objectContaining({ lapTimeHistory: [[88]] })
    );
    expect(replay.send).toHaveBeenCalledWith(
      CHANNEL_DELIVERY,
      'standings.snapshot',
      expect.objectContaining({
        firstObservedLap: [2],
        lastPitLap: [undefined],
      })
    );
  });

  it('resets cadence on a phase change and history on a same-number reconnect', () => {
    const replay = startReplay();
    replay.frame(90, { ...lap(1, 90), SessionNum: 0 });
    replay.frame(181, { ...lap(2, 91, true), SessionNum: 0 });
    expect(replay.timing()?.lapTimeHistory).toEqual([[91]]);

    // One tick later is inside the standings processor's 5 Hz interval.
    const raceTick = 181 * 60 + 1;
    replay.frame(0, lap(0, -1), raceTick);
    expect(replay.standings()).toMatchObject({
      sessionNum: 1,
      firstObservedLap: [1],
    });
    expect(replay.timing()?.lapTimeHistory).toEqual([[]]);
    replay.frame(89, lap(1, 89, true), raceTick + 89 * 60);
    expect(replay.timing()?.lapTimeHistory).toEqual([[89]]);
    expect(replay.standings()?.lastPitLap).toEqual([2]);

    replay.disconnect();
    expect(replay.standings()?.lastPitLap).toEqual([]);
    expect(replay.timing()?.lapTimeHistory).toEqual([]);
    replay.enter();
    replay.frame(180, lap(2, 92));
    expect(replay.standings()?.firstObservedLap).toEqual([3]);
    expect(replay.timing()?.lapTimeHistory).toEqual([[]]);
    replay.frame(270, lap(3, 90));
    expect(replay.timing()?.lapTimeHistory).toEqual([[90]]);
  });

  it('ranks each class from green and distinguishes a tow from a normal pit entry', () => {
    const replay = startReplay();
    const field = {
      CarIdxClass: [10, 20, 10, 20],
      CarIdxLapCompleted: [0, 0, 0, 0],
      CarIdxLapDistPct: [0.97, 0.96, 0.98, 0.965],
      CarIdxTrackSurface: [OnTrack, OnTrack, OnTrack, OnTrack],
    };
    replay.frame(0, { ...field, SessionState: SessionState.ParadeLaps });
    expect(replay.standings()?.liveClassPosition).toEqual([]);
    replay.frame(0.2, field);
    expect(replay.standings()?.liveClassPosition).toEqual([2, 2, 1, 1]);

    // Both trailing cars reach their stalls ahead of their class rivals.
    // Only car 1 drove through pit entry. Car 0 jumped there from the track.
    replay.frame(85, {
      ...field,
      CarIdxLapDistPct: [0.4, 0.94, 0.5, 0.942],
      CarIdxTrackSurface: [OnTrack, ApproachingPits, OnTrack, OnTrack],
    });
    replay.frame(87, {
      ...field,
      CarIdxLapDistPct: [0.95, 0.95, 0.52, 0.948],
      CarIdxTrackSurface: [InPitStall, InPitStall, OnTrack, OnTrack],
    });
    expect(replay.standings()?.liveClassPosition).toEqual([2, 1, 1, 2]);
  });
});
