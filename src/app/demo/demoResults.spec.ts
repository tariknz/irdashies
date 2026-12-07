import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session, Telemetry } from '@irdashies/types';
import { StandingsProcessor } from '../processors/StandingsProcessor';
import { generateMockData } from './generateMockData';

interface Published {
  session: Session;
  frameCount: number;
}

const runDemo = (seconds: number) => {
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
    const { sessions, frames, battlePositions } = runDemo(60);
    const playerCarIdx = sessions[0].session.DriverInfo.DriverCarIdx;
    frames.forEach((frame, index) => {
      expect(battlePositions[index]).toBe(
        frame.CarIdxClassPosition.value[playerCarIdx]
      );
    });
  });
});
