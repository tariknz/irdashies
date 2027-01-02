import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GlobalFlags,
  SessionState,
  type Session,
  type Telemetry,
} from '@irdashies/types';
import recordedTelemetry from '../irsdk/node/utils/mock-data/telemetry.json';
import recordedSession from '../irsdk/node/utils/mock-data/session.json';
import { createDemoSession } from './demoSession';
import { createDemoTimeline, DEMO_LOOP_SECONDS } from './demoScenario';
import { DEMO_SPEED, generateMockData } from './generateMockData';
import { defineDemoTimeline } from './timeline';

const demoSession = createDemoSession(recordedSession as unknown as Session);

describe('createDemoSession badges', () => {
  it('gives every demo driver a badge the sheet can draw', () => {
    for (const driver of demoSession.DriverInfo.Drivers) {
      expect([
        'sr-noob',
        'sr-saint',
        'sr-clean',
        'sr-warning',
        'sr-probation',
      ]).toContain(driver.LmuRating?.badge);
    }
  });

  it('carries no ranks, so the Rating column keeps the recorded licence', () => {
    for (const driver of demoSession.DriverInfo.Drivers) {
      expect(driver.LmuRating?.driverRank).toBeUndefined();
      expect(driver.LmuRating?.safetyRank).toBeUndefined();
    }
  });
});

describe('generateMockData', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('supplies the same active race fields to every demo consumer without changing the recording', () => {
    const bridge = generateMockData();
    const frames: Telemetry[] = [];
    const originalState = recordedTelemetry.SessionState.value[0];
    bridge.onTelemetry((frame) => frames.push(frame));
    vi.advanceTimersByTime(100);
    expect(frames.length).toBeGreaterThan(0);
    for (const frame of frames) {
      expect(frame.SessionState.value[0]).toBe(SessionState.Racing);
      expect(frame.SessionFlags.value[0]).toBe(GlobalFlags.Green);
      expect(frame.SessionLapsRemainEx.value).toEqual(
        frame.SessionLapsRemain.value
      );
    }
    expect(recordedTelemetry.SessionState.value[0]).toBe(originalState);
    bridge.stop();
  });

  it("reports the player's speed as the distance it covers", () => {
    const bridge = generateMockData();
    const frames: Telemetry[] = [];
    bridge.onTelemetry((frame) => frames.push(frame));
    vi.advanceTimersByTime((DEMO_LOOP_SECONDS + 5) * 1000);
    bridge.stop();
    const trackLength = 5220;
    const mismatches: string[] = [];
    for (let index = 1; index < frames.length; index += 1) {
      const before = frames[index - 1];
      const frame = frames[index];
      let travelled =
        (frame.LapDistPct.value[0] ?? 0) - (before.LapDistPct.value[0] ?? 0);
      if (travelled < -0.5) travelled += 1;
      const seconds =
        (frame.SessionTime.value[0] ?? 0) - (before.SessionTime.value[0] ?? 0);
      const speed = frame.Speed.value[0] ?? 0;
      const covered = (travelled * trackLength) / seconds;
      if (Math.abs(speed - covered) > 0.5) {
        mismatches.push(`frame ${index}: ${speed} vs ${covered}`);
      }
    }
    expect(mismatches.slice(0, 5)).toEqual([]);
  });

  it("keeps a beat's patched values out of the next tick's inputs", () => {
    const timeline = defineDemoTimeline(30, [
      {
        id: 'clutch-in',
        start: 0,
        duration: 1,
        telemetry: () => ({ Clutch: [0.9] }),
      },
    ]);
    const bridge = generateMockData(undefined, { timeline });
    const frames: Telemetry[] = [];
    bridge.onTelemetry((frame) => frames.push(frame));
    vi.advanceTimersByTime(2000);
    bridge.stop();
    const recordedClutch = recordedTelemetry.Clutch.value[0];
    expect(frames.some((frame) => frame.Clutch.value[0] === 0.9)).toBe(true);
    expect(
      frames.filter((frame) => frame.ClutchRaw.value[0] !== recordedClutch)
    ).toHaveLength(0);
    expect(frames[frames.length - 1].Clutch.value[0]).toBe(recordedClutch);
  });

  it('runs the demo clock and the player lap at the demo speed', () => {
    const bridge = generateMockData();
    const frames: Telemetry[] = [];
    bridge.onTelemetry((frame) => frames.push(frame));
    vi.advanceTimersByTime(1000);
    bridge.stop();
    const first = frames[0];
    const last = frames[frames.length - 1];
    const wallSeconds = (frames.length - 1) / 60;
    const sessionSeconds =
      (last.SessionTime.value[0] ?? 0) - (first.SessionTime.value[0] ?? 0);
    const lapFraction = last.LapDistPct.value[0] - first.LapDistPct.value[0];
    const lapSeconds = demoSession.DriverInfo.DriverCarEstLapTime;
    expect(DEMO_SPEED).toBeGreaterThan(1);
    expect(sessionSeconds / wallSeconds).toBeCloseTo(DEMO_SPEED, 5);
    expect((lapFraction * lapSeconds) / sessionSeconds).toBeCloseTo(1, 1);
  });

  describe('demo race order', () => {
    const lastFrame = () => {
      const bridge = generateMockData();
      const frames: Telemetry[] = [];
      bridge.onTelemetry((frame) => frames.push(frame));
      vi.advanceTimersByTime(500);
      bridge.stop();
      return frames[frames.length - 1];
    };
    const values = (frame: Telemetry, key: keyof Telemetry) =>
      (frame[key] as { value: number[] }).value;
    const drivers = demoSession.DriverInfo.Drivers;

    it('keeps each car estimated time within its current lap', () => {
      const frame = lastFrame();
      const pcts = values(frame, 'CarIdxLapDistPct');
      const estTimes = values(frame, 'CarIdxEstTime');
      for (const driver of drivers) {
        if (!(pcts[driver.CarIdx] >= 0)) continue;
        expect(estTimes[driver.CarIdx]).toBeGreaterThanOrEqual(0);
        expect(estTimes[driver.CarIdx]).toBeLessThanOrEqual(
          driver.CarClassEstLapTime > 0 ? driver.CarClassEstLapTime : 90
        );
      }
    });

    it('gives every classified car its own overall position', () => {
      const positions = values(lastFrame(), 'CarIdxPosition').filter(
        (position) => position > 0
      );
      expect(new Set(positions).size).toBe(positions.length);
      expect([...positions].sort((a, b) => a - b)).toEqual(
        positions.map((_, index) => index + 1)
      );
    });

    it('numbers each class from 1, separately from the overall order', () => {
      const frame = lastFrame();
      const positions = values(frame, 'CarIdxPosition');
      const classPositions = values(frame, 'CarIdxClassPosition');
      const byClass = new Map<number, number[]>();
      for (const driver of drivers) {
        if (!(positions[driver.CarIdx] > 0)) continue;
        const list = byClass.get(driver.CarClassID) ?? [];
        list.push(classPositions[driver.CarIdx]);
        byClass.set(driver.CarClassID, list);
      }
      expect(byClass.size).toBeGreaterThan(1);
      for (const list of byClass.values()) {
        expect([...list].sort((a, b) => a - b)).toEqual(
          list.map((_, index) => index + 1)
        );
      }
    });

    it('races the player on the same lap as the field so the order can change', () => {
      const frame = lastFrame();
      const pcts = values(frame, 'CarIdxLapDistPct');
      const positions = values(frame, 'CarIdxPosition');
      const f2 = values(frame, 'CarIdxF2Time');
      const paceIdx = recordedSession.DriverInfo.PaceCarIdx;
      expect(positions[paceIdx]).toBe(0);
      const estLaps = new Map(
        drivers.map((driver) => [driver.CarIdx, driver.CarClassEstLapTime])
      );
      pcts.forEach((pct, idx) => {
        if (pct < 0 || idx === paceIdx) return;
        expect(f2[idx]).toBeLessThan(estLaps.get(idx) ?? 90);
      });
    });

    it('moves the AI cars at different speeds so they change places', () => {
      const bridge = generateMockData();
      const frames: Telemetry[] = [];
      bridge.onTelemetry((frame) => frames.push(frame));
      vi.advanceTimersByTime(1000);
      bridge.stop();
      const playerIdx = recordedSession.DriverInfo.DriverCarIdx;
      const paceIdx = recordedSession.DriverInfo.PaceCarIdx;
      const first = values(frames[0], 'CarIdxLapDistPct');
      const last = values(frames[frames.length - 1], 'CarIdxLapDistPct');
      const advances = new Set(
        first
          .map((pct, idx) => ({ pct, idx }))
          .filter(
            ({ pct, idx }) =>
              pct >= 0 &&
              idx !== playerIdx &&
              idx !== paceIdx &&
              last[idx] > pct
          )
          .map(({ pct, idx }) => (last[idx] - pct).toFixed(6))
      );
      expect(advances.size).toBeGreaterThan(1);
    });

    it('measures the gap to the leader in the trailing car lap time, as EstTime does', () => {
      const frame = lastFrame();
      const pcts = values(frame, 'CarIdxLapDistPct');
      const laps = values(frame, 'CarIdxLapCompleted');
      const f2 = values(frame, 'CarIdxF2Time');
      const positions = values(frame, 'CarIdxPosition');
      const leaderIdx = positions.indexOf(1);
      const leaderProgress = laps[leaderIdx] + pcts[leaderIdx];
      const estLaps = new Map(
        drivers.map((driver) => [driver.CarIdx, driver.CarClassEstLapTime])
      );
      const playerIdx = recordedSession.DriverInfo.DriverCarIdx;
      expect(f2[playerIdx]).toBeCloseTo(
        (leaderProgress - laps[playerIdx] - pcts[playerIdx]) *
          (estLaps.get(playerIdx) ?? 90),
        6
      );
    });

    it('reports laps started in CarIdxLap, matching the player Lap', () => {
      const frame = lastFrame();
      const playerIdx = recordedSession.DriverInfo.DriverCarIdx;
      expect(values(frame, 'CarIdxLap')[playerIdx]).toBe(
        values(frame, 'Lap')[0]
      );
      const pcts = values(frame, 'CarIdxLapDistPct');
      const laps = values(frame, 'CarIdxLap');
      pcts.forEach((pct, idx) => {
        if (pct < 0) expect(laps[idx]).toBe(-1);
      });
    });
  });

  it('reports the time each completed player lap took', () => {
    const bridge = generateMockData();
    const lapTimes = new Set<number>();
    bridge.onTelemetry((frame) => {
      lapTimes.add((frame.LapLastLapTime as { value: number[] }).value[0]);
    });
    vi.advanceTimersByTime((DEMO_LOOP_SECONDS + 10) * 1000);
    bridge.stop();
    const estimate = demoSession.DriverInfo.DriverCarEstLapTime;
    expect(lapTimes.size).toBeGreaterThan(2);
    for (const lapTime of lapTimes) {
      expect(lapTime).toBeGreaterThan(estimate * 0.97);
      expect(lapTime).toBeLessThan(estimate * 1.5);
    }
  }, 30_000);

  it('keeps the time of day within one day', () => {
    const bridge = generateMockData();
    const frames: Telemetry[] = [];
    bridge.onTelemetry((frame) => frames.push(frame));
    vi.advanceTimersByTime(100);
    bridge.stop();
    for (const frame of frames) {
      const timeOfDay = (frame.SessionTimeOfDay as { value: number[] })
        .value[0];
      expect(timeOfDay).toBeGreaterThanOrEqual(0);
      expect(timeOfDay).toBeLessThan(86_400);
    }
  });

  it('keeps the lap and blind-spot cells until their value changes', () => {
    const bridge = generateMockData();
    const frames: Telemetry[] = [];
    bridge.onTelemetry((frame) => frames.push(frame));
    vi.advanceTimersByTime(200);
    bridge.stop();
    const [first, second] = frames;
    expect(second.LapCompleted).toBe(first.LapCompleted);
    expect(second.LapLastLapTime).toBe(first.LapLastLapTime);
    expect(second.CarLeftRight).toBe(first.CarLeftRight);
  });

  it('points the camera at the requested group and car', () => {
    const bridge = generateMockData();
    const frames: Telemetry[] = [];
    bridge.onTelemetry((frame) => frames.push(frame));
    const watched = demoSession.DriverInfo.Drivers.find(
      (driver) =>
        driver.CarIdx !== recordedTelemetry.CamCarIdx.value[0] &&
        driver.CarNumber
    );
    if (!watched) throw new Error('Demo session has no second car');

    bridge.changeCameraNumber(watched.CarNumber, 11, 0);
    vi.advanceTimersByTime(100);
    bridge.changeCameraNumber('no-such-car', 0, 0);
    frames.length = 0;
    vi.advanceTimersByTime(100);
    bridge.stop();

    const last = frames[frames.length - 1];
    expect(last.CamGroupNumber.value[0]).toBe(11);
    expect(last.CamCarIdx.value[0]).toBe(watched.CarIdx);
    expect(recordedTelemetry.CamGroupNumber.value[0]).toBe(21);
  });

  it('times the race order as its own perf section', () => {
    const metrics = { markStart: vi.fn(), markEnd: vi.fn() };
    const bridge = generateMockData(undefined, { metrics });
    bridge.onTelemetry(() => undefined);
    vi.advanceTimersByTime(100);
    bridge.stop();
    expect(metrics.markStart).toHaveBeenCalledWith('mockRaceOrder');
    expect(metrics.markEnd).toHaveBeenCalledWith('mockRaceOrder');
    expect(metrics.markStart).toHaveBeenCalledWith('mockMotion');
    expect(metrics.markEnd).toHaveBeenCalledWith('mockMotion');
    expect(metrics.markEnd).toHaveBeenCalledTimes(
      metrics.markStart.mock.calls.length
    );
  });

  it('republishes a car array only when one of its values changes', () => {
    const bridge = generateMockData();
    const frames: Telemetry[] = [];
    bridge.onTelemetry((frame) => frames.push(frame));
    vi.advanceTimersByTime(200);
    bridge.stop();
    const [, second, third] = frames;
    expect(third.CarIdxTrackSurface).toBe(second.CarIdxTrackSurface);
    expect(third.CarIdxOnPitRoad).toBe(second.CarIdxOnPitRoad);
    expect(third.CarIdxLap).toBe(second.CarIdxLap);
    expect(third.CarIdxLapCompleted).toBe(second.CarIdxLapCompleted);
    expect(third.CarIdxLapDistPct).not.toBe(second.CarIdxLapDistPct);
    expect(third.CarIdxLapDistPct.value).not.toEqual(
      second.CarIdxLapDistPct.value
    );
  });

  it('rebuilds the tyre and car-system cells at 10 Hz and reuses them in between', () => {
    const bridge = generateMockData();
    const frames: Telemetry[] = [];
    bridge.onTelemetry((frame) => frames.push(frame));
    vi.advanceTimersByTime(200);
    bridge.stop();
    const cells = frames.map((frame) => frame.LFtempCM);
    expect(cells[1]).toBe(cells[0]);
    expect(cells[5]).toBe(cells[0]);
    expect(cells[6]).not.toBe(cells[0]);
    expect(cells[6].value[0]).not.toBe(cells[0].value[0]);
  });

  it('moves the raw pedals with the processed ones, as a car without assists would', () => {
    const bridge = generateMockData();
    const frames: Telemetry[] = [];
    bridge.onTelemetry((frame) => frames.push(frame));
    vi.advanceTimersByTime(1000);
    const value = (frame: Telemetry, key: keyof Telemetry) =>
      (frame[key] as { value: number[] }).value[0];
    for (const frame of frames) {
      expect(value(frame, 'ThrottleRaw')).toBe(value(frame, 'Throttle'));
      expect(value(frame, 'BrakeRaw')).toBe(value(frame, 'Brake'));
      expect(value(frame, 'ClutchRaw')).toBe(value(frame, 'Clutch'));
    }
    // Moving, not stuck at the recording's 0.
    const brakes = new Set(frames.map((frame) => value(frame, 'BrakeRaw')));
    expect(brakes.size).toBeGreaterThan(1);
    bridge.stop();
  });

  it('preserves explicit recording state instead of applying demo defaults', () => {
    const telemetry = structuredClone(
      recordedTelemetry
    ) as unknown as Telemetry;
    telemetry.SessionState.value[0] = SessionState.Checkered;
    const bridge = generateMockData({
      telemetry,
      sessionInfo: recordedSession as unknown as Session,
    });
    const receive = vi.fn();
    bridge.onTelemetry(receive);
    vi.advanceTimersByTime(100);
    expect(receive).toHaveBeenCalled();
    expect(receive.mock.calls[0][0].SessionState.value[0]).toBe(
      SessionState.Checkered
    );
    bridge.stop();
  });

  it('resumes telemetry for subscribers added after stop()', () => {
    // Regression: stop() cleared the intervals but left the handles truthy,
    // so the "start the interval only once" guards blocked any restart — a
    // stop()ed instance delivered nothing to later subscribers, silently.
    const bridge = generateMockData();

    const before = vi.fn();
    bridge.onTelemetry(before);
    vi.advanceTimersByTime(100);
    expect(before).toHaveBeenCalled();

    bridge.stop();

    const after = vi.fn();
    bridge.onTelemetry(after);
    vi.advanceTimersByTime(100);
    expect(after).toHaveBeenCalled();

    bridge.stop();
  });

  it('publishes sessions to all listeners and running state immediately to each new listener', () => {
    const bridge = generateMockData();
    const firstSession = vi.fn();
    const secondSession = vi.fn();
    const firstRunning = vi.fn();
    const secondRunning = vi.fn();

    const leaveSession = bridge.onSessionData(firstSession);
    bridge.onSessionData(secondSession);
    bridge.onRunningState(firstRunning);
    bridge.onRunningState(secondRunning);
    expect(firstSession).toHaveBeenCalledTimes(2);
    expect(secondSession).toHaveBeenCalledTimes(1);
    expect(firstRunning).toHaveBeenCalledTimes(1);
    expect(secondRunning).toHaveBeenCalledWith(true);

    leaveSession?.();
    vi.advanceTimersByTime(2000);
    expect(firstSession).toHaveBeenCalledTimes(2);
    expect(secondSession).toHaveBeenCalledTimes(2);
    expect(firstRunning).toHaveBeenCalledTimes(3);

    bridge.stop();
    vi.advanceTimersByTime(2000);
    expect(secondSession).toHaveBeenCalledTimes(2);
    expect(firstRunning).toHaveBeenCalledTimes(3);
  });

  it('emits a team racing session with distinct team names for the running mock app', () => {
    const bridge = generateMockData();
    const onSession = vi.fn();

    bridge.onSessionData(onSession);

    const session = onSession.mock.calls[0][0] as Session;
    const drivers = session.DriverInfo.Drivers.filter(
      (driver) => !driver.CarIsPaceCar
    );
    expect(session.WeekendInfo.TeamRacing).toBe(1);
    expect(drivers.every((driver) => driver.TeamID > 0)).toBe(true);
    expect(drivers.every((driver) => driver.TeamName !== driver.UserName)).toBe(
      true
    );
    expect(
      new Set(drivers.map((driver) => driver.TeamName)).size
    ).toBeGreaterThan(1);

    bridge.stop();
  });
});

describe('generateMockData with a steady player', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** The player's slowest and fastest speed over one whole demo loop. */
  const speedRange = (steadyPlayer: boolean) => {
    const bridge = generateMockData(undefined, {
      timeline: createDemoTimeline({ steadyPlayer }),
    });
    let slowest = Infinity;
    let fastest = 0;
    bridge.onTelemetry((frame) => {
      const speed = frame.Speed.value[0] ?? 0;
      slowest = Math.min(slowest, speed);
      fastest = Math.max(fastest, speed);
    });
    vi.advanceTimersByTime((DEMO_LOOP_SECONDS / DEMO_SPEED + 5) * 1000);
    bridge.stop();
    return { slowest, fastest };
  };

  it('slows the player in the full scenario', () => {
    const { slowest, fastest } = speedRange(false);
    expect(slowest).toBeLessThan(fastest * 0.1);
  });

  it('keeps the player lapping at an even pace through the whole loop', () => {
    const { slowest, fastest } = speedRange(true);
    expect(fastest).toBeGreaterThan(0);
    expect(slowest).toBeGreaterThan(fastest * 0.9);
  });

  it('leaves out only the beats that change the player pace', () => {
    const full = createDemoTimeline().beats;
    const steady = createDemoTimeline({ steadyPlayer: true }).beats;
    expect(steady.some((beat) => beat.playerPace)).toBe(false);
    expect(steady.map((beat) => beat.id)).toEqual(
      full.filter((beat) => !beat.playerPace).map((beat) => beat.id)
    );
    expect(full.length - steady.length).toBe(3);
  });
});
