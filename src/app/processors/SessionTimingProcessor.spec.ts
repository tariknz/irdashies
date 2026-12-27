import { describe, expect, it } from 'vitest';
import type { Session, Telemetry } from '@irdashies/types';
import { SessionState } from '@irdashies/types';
import { SessionTimingProcessor } from './SessionTimingProcessor';

const session = {
  DriverInfo: {
    DriverCarIdx: 1,
    Drivers: [{ CarIdx: 0, CarClassEstLapTime: 60 }, { CarIdx: 1 }],
  },
  SessionInfo: {
    Sessions: [{ SessionNum: 0, SessionType: 'Race', SessionLaps: 10 }],
  },
} as unknown as Session;

const frame = (overrides: Record<string, unknown> = {}) =>
  Object.fromEntries(
    Object.entries({
      SessionTime: 20,
      SessionNum: 0,
      SessionState: SessionState.Racing,
      SessionTimeTotal: 600,
      SessionTimeRemain: 604800,
      CamCarIdx: 1,
      LapDistPct: 0.25,
      CarIdxLap: [2, 2],
      CarIdxPosition: [1, 2],
      CarIdxLapDistPct: [0.5, 0.25],
      CarIdxBestLapTime: [60, 61],
      CarIdxLapCompleted: [1, 1],
      CarIdxLastLapTime: [60, 61],
      ...overrides,
    }).map(([key, value]) => [
      key,
      { value: Array.isArray(value) ? value : [value] },
    ])
  ) as unknown as Telemetry;

describe('SessionTimingProcessor', () => {
  it('projects fixed-lap timing for the focused car', () => {
    const processor = new SessionTimingProcessor(() => [60, 61]);
    processor.init(session);
    processor.onFrame(frame());
    expect(processor.snapshot()).toMatchObject({
      sessionType: 'Race',
      state: SessionState.Racing,
      currentLap: 2,
      totalLaps: 10,
      isFixedLapRace: true,
      totalRaceLaps: 10,
      totalRaceTime: 600,
      adjustedRaceTime: 600,
      sessionNum: 0,
    });
  });

  it('follows the real race leader when league mode hides it', () => {
    const run = (positions: Record<string, unknown>) => {
      const processor = new SessionTimingProcessor(() => [60, 61]);
      processor.init({
        ...session,
        SessionInfo: {
          Sessions: [
            { SessionNum: 0, SessionType: 'Race', SessionLaps: 'unlimited' },
          ],
        },
      } as unknown as Session);
      const snapshots = [];
      for (const [time, laps, state] of [
        [10, [3, 2], SessionState.Warmup],
        [11, [3, 2], SessionState.Racing],
        [40, [4, 2], SessionState.Racing],
      ] as const) {
        processor.onFrame(
          frame({
            SessionTime: time,
            SessionState: state,
            SessionTimeRemain: 300,
            CarIdxLap: laps,
            ...positions,
          })
        );
        snapshots.push({ ...processor.snapshot() });
      }
      return snapshots;
    };
    const real = run({ CarIdxPosition: [1, 2] });
    const league = run({
      CarIdxPosition: [0, 1],
      LeagueSimCarIdxPosition: [1, 2],
    });
    const visibleOnly = run({ CarIdxPosition: [0, 1] });
    expect(league).toEqual(real);
    expect(visibleOnly).not.toEqual(real);
  });

  it('takes a hidden leader’s class estimate before it has lap times', () => {
    const run = (hidden: boolean) => {
      const leader = { CarIdx: 0, CarClassEstLapTime: 60 };
      const processor = new SessionTimingProcessor(() => []);
      processor.init({
        ...session,
        DriverInfo: {
          DriverCarIdx: 1,
          Drivers: hidden ? [{ CarIdx: 1 }] : [leader, { CarIdx: 1 }],
          LeagueHiddenDrivers: hidden ? [leader] : [],
        },
      } as unknown as Session);
      processor.onFrame(frame({ CarIdxBestLapTime: [-1, 120] }));
      return processor.snapshot();
    };
    expect(run(true)).toEqual(run(false));
    expect(run(true).totalRaceTime).toBe(600);
  });

  it('captures the green transition and freezes the lap at checkered', () => {
    const processor = new SessionTimingProcessor();
    processor.init(session);
    processor.onFrame(
      frame({ SessionTime: 10, SessionState: SessionState.Warmup })
    );
    processor.onFrame(
      frame({ SessionTime: 11, SessionState: SessionState.Racing })
    );
    expect(processor.snapshot().greenFlagTimestamp).toBe(11);
    processor.onFrame(
      frame({
        SessionTime: 12,
        SessionState: SessionState.Checkered,
        CarIdxLap: [3, 3],
      })
    );
    processor.onFrame(
      frame({
        SessionTime: 13,
        SessionState: SessionState.Checkered,
        CarIdxLap: [4, 4],
      })
    );
    expect(processor.snapshot().currentLap).toBe(3);
    expect(processor.snapshot().totalRaceLaps).toBe(3);
  });

  it('recovers the green flag time from the race clock when joining mid-race', () => {
    const processor = new SessionTimingProcessor(() => [0, 0]);
    processor.init(session);
    processor.onFrame(
      frame({
        SessionTime: 20890,
        SessionTimeTotal: 21600,
        SessionTimeRemain: 720,
        CarIdxLap: [180, 180],
        CarIdxPosition: [1, 2],
      })
    );

    expect(processor.snapshot()).toMatchObject({
      greenFlagTimestamp: 10,
      isFixedLapRace: false,
      timeRemaining: 720,
    });
  });

  it('ignores an invalid race clock until a valid one arrives', () => {
    const processor = new SessionTimingProcessor(() => [0, 0]);
    processor.init(session);
    processor.onFrame(
      frame({
        SessionTime: 100,
        SessionTimeTotal: 604800,
        SessionTimeRemain: 720,
      })
    );
    processor.onFrame(
      frame({
        SessionTime: 110,
        SessionTimeTotal: 21600,
        SessionTimeRemain: 720,
      })
    );
    expect(processor.snapshot().greenFlagTimestamp).toBe(0);

    processor.onFrame(
      frame({
        SessionTime: 210,
        SessionTimeTotal: 21600,
        SessionTimeRemain: 21400,
      })
    );
    expect(processor.snapshot().greenFlagTimestamp).toBe(10);
  });

  it('recovers a missed green flag and keeps it across later pauses', () => {
    const processor = new SessionTimingProcessor();
    processor.init(session);
    processor.onFrame(
      frame({ SessionTime: 10, SessionState: SessionState.Warmup })
    );
    processor.pause();
    processor.onFrame(frame({ SessionTime: 312, SessionTimeRemain: 300 }));
    expect(processor.snapshot().greenFlagTimestamp).toBe(12);

    processor.pause();
    processor.onFrame(frame({ SessionTime: 412, SessionTimeRemain: 190 }));
    expect(processor.snapshot().greenFlagTimestamp).toBe(12);
  });

  it('uses the leader-lap fallback instead of the clock on LMU frames', () => {
    const processor = new SessionTimingProcessor(() => [0, 0]);
    processor.init(session);
    processor.onFrame(
      frame({
        SessionTime: 1251,
        SessionTimeTotal: 3600,
        SessionTimeRemain: 2349.5,
        LmuNotInSession: [false],
      })
    );
    expect(processor.snapshot().greenFlagTimestamp).toBe(0);

    processor.onFrame(
      frame({
        SessionTime: 1400,
        SessionTimeTotal: 3600,
        SessionTimeRemain: 2200.5,
        CarIdxLap: [3, 3],
        LmuNotInSession: [false],
      })
    );
    expect(processor.snapshot().greenFlagTimestamp).toBe(1220);
  });

  it('keeps the lap-increase fallback while the race clock is invalid', () => {
    const processor = new SessionTimingProcessor(() => [0, 0]);
    processor.init(session);
    processor.onFrame(
      frame({
        SessionTime: 100,
        SessionTimeTotal: 604800,
        SessionTimeRemain: 720,
      })
    );
    processor.onFrame(
      frame({
        SessionTime: 400,
        SessionTimeTotal: 604800,
        SessionTimeRemain: 720,
        CarIdxLap: [3, 3],
      })
    );

    expect(processor.snapshot().greenFlagTimestamp).toBe(220);
  });

  it('resets on session changes and ignores replay scrubbing', () => {
    const processor = new SessionTimingProcessor();
    processor.init(session);
    processor.onFrame(frame());
    processor.onLifecycle({ type: 'sessionNumChange' });
    expect(processor.snapshot()).toMatchObject({
      sessionNum: null,
      currentLap: 0,
    });
    processor.onLifecycle({ type: 'enter', replay: true });
    processor.onFrame(frame({ SessionTime: 30 }));
    expect(processor.snapshot().currentLap).toBe(0);
  });
});
