import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session, Telemetry } from '@irdashies/types';
import { StandingsProcessor } from '../processors/StandingsProcessor';
import { generateMockData } from './generateMockData';

interface Published {
  session: Session;
  frameCount: number;
}

const runDemo = (seconds: number, { battle = false } = {}) => {
  const bridge = generateMockData();
  const sessions: Published[] = [];
  const frames: Telemetry[] = [];
  const standings = new StandingsProcessor();
  const battlePositions: number[] = [];
  bridge.onSessionData((session) => {
    sessions.push({ session, frameCount: frames.length });
    standings.init(session);
  });
  bridge.onTelemetry((frame) => {
    frames.push(frame);
    if (!battle) return;
    standings.onFrame(frame);
    const playerCarIdx = sessions[0]?.session.DriverInfo.DriverCarIdx ?? -1;
    battlePositions.push(
      standings.snapshot().liveClassPosition[playerCarIdx] ?? -1
    );
  });
  vi.advanceTimersByTime(seconds * 1000);
  bridge.stop();
  return { sessions, frames, battlePositions };
};

const raceResults = (session: Session, frame: Telemetry) =>
  session.SessionInfo.Sessions.find(
    (entry) => entry.SessionNum === frame.SessionNum.value[0]
  )?.ResultsPositions ?? [];

describe('demo race results', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('starts from the demo race, not the recorded finishing order', () => {
    const { sessions, frames } = runDemo(0.1);
    const results = raceResults(sessions[0].session, frames[0]);
    const laps = frames[0].CarIdxLapCompleted.value;
    expect(results.length).toBeGreaterThan(0);
    for (const result of results) {
      expect(result.LapsComplete).toBe(Math.max(0, laps[result.CarIdx] ?? 0));
    }
    const playerCarIdx = sessions[0].session.DriverInfo.DriverCarIdx;
    const player = results.find((result) => result.CarIdx === playerCarIdx);
    expect((player?.ClassPosition ?? -1) + 1).toBe(
      frames[0].CarIdxClassPosition.value[playerCarIdx]
    );
  });

  it('moves the standings when the player crosses the line', () => {
    const { sessions, frames } = runDemo(90);
    const playerCarIdx = sessions[0].session.DriverInfo.DriverCarIdx;
    const crossings = frames.flatMap((frame, index) =>
      index > 0 &&
      frame.LapCompleted.value[0] !== frames[index - 1].LapCompleted.value[0]
        ? [index]
        : []
    );
    expect(crossings.length).toBeGreaterThan(1);
    for (const crossing of crossings) {
      const next = sessions.find(({ frameCount }) => frameCount > crossing + 1);
      if (!next) continue;
      const player = raceResults(next.session, frames[crossing]).find(
        (result) => result.CarIdx === playerCarIdx
      );
      expect(player?.LapsComplete).toBe(frames[crossing].LapCompleted.value[0]);
      expect((player?.ClassPosition ?? -1) + 1).toBe(
        frames[crossing].CarIdxClassPosition.value[playerCarIdx]
      );
      expect(player?.LastTime).toBeGreaterThan(0);
    }
  });

  it('gives the battle the same player position as the relative', () => {
    const { sessions, frames, battlePositions } = runDemo(60, { battle: true });
    const playerCarIdx = sessions[0].session.DriverInfo.DriverCarIdx;
    frames.forEach((frame, index) => {
      expect(battlePositions[index]).toBe(
        frame.CarIdxClassPosition.value[playerCarIdx]
      );
    });
  });
  describe('lap times', () => {
    const values = (frame: Telemetry, key: keyof Telemetry) =>
      (frame[key] as { value: number[] }).value;

    it('gives every car on track a last and best lap from the start', () => {
      const { sessions, frames } = runDemo(0.1);
      const paceCarIdx = sessions[0].session.DriverInfo.PaceCarIdx;
      const pcts = values(frames[0], 'CarIdxLapDistPct');
      const last = values(frames[0], 'CarIdxLastLapTime');
      const best = values(frames[0], 'CarIdxBestLapTime');
      const bestNum = values(frames[0], 'CarIdxBestLapNum');
      const onTrack = pcts.flatMap((pct, carIdx) => (pct >= 0 ? [carIdx] : []));
      expect(onTrack.length).toBeGreaterThan(10);
      for (const carIdx of onTrack) {
        if (carIdx === paceCarIdx) continue;
        expect(last[carIdx]).toBeGreaterThan(90);
        expect(best[carIdx]).toBeGreaterThan(90);
        expect(best[carIdx]).toBeLessThanOrEqual(last[carIdx]);
        expect(bestNum[carIdx]).toBeGreaterThan(0);
      }
    });

    it('changes a car lap times only when it crosses the line, matching the results', () => {
      const { sessions, frames } = runDemo(90);
      const changedWithoutCrossing: string[] = [];
      for (let index = 1; index < frames.length; index += 1) {
        const before = frames[index - 1];
        const frame = frames[index];
        const laps = values(frame, 'CarIdxLapCompleted');
        const lapsBefore = values(before, 'CarIdxLapCompleted');
        const last = values(frame, 'CarIdxLastLapTime');
        const lastBefore = values(before, 'CarIdxLastLapTime');
        last.forEach((time, carIdx) => {
          if (
            laps[carIdx] === lapsBefore[carIdx] &&
            time !== lastBefore[carIdx]
          ) {
            changedWithoutCrossing.push(`car ${carIdx} at frame ${index}`);
          }
        });
      }
      expect(changedWithoutCrossing).toEqual([]);
      const final = frames[frames.length - 1];
      const published = sessions[sessions.length - 1];
      const results = raceResults(published.session, final);
      const frameAtPublish = frames[published.frameCount - 1];
      for (const result of results) {
        expect(result.LastTime).toBe(
          values(frameAtPublish, 'CarIdxLastLapTime')[result.CarIdx]
        );
        expect(result.FastestTime).toBe(
          values(frameAtPublish, 'CarIdxBestLapTime')[result.CarIdx]
        );
      }
      const playerCarIdx = published.session.DriverInfo.DriverCarIdx;
      expect(final.LapLastLapTime.value[0]).toBe(
        values(final, 'CarIdxLastLapTime')[playerCarIdx]
      );
      expect(final.LapBestLapTime.value[0]).toBe(
        values(final, 'CarIdxBestLapTime')[playerCarIdx]
      );
    });

    it('varies a car lap times from lap to lap', () => {
      const { frames } = runDemo(120);
      const lapTimes = new Map<number, Set<number>>();
      for (const frame of frames) {
        values(frame, 'CarIdxLastLapTime').forEach((time, carIdx) => {
          if (time <= 0) return;
          const seen = lapTimes.get(carIdx) ?? new Set<number>();
          seen.add(Math.round(time * 1000));
          lapTimes.set(carIdx, seen);
        });
      }
      const varied = [...lapTimes.values()].filter((seen) => seen.size >= 3);
      expect(varied.length).toBeGreaterThan(10);
    });
  });
});
