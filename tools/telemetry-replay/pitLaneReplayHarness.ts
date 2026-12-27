import { expect } from 'vitest';
import { PitLaneProcessor } from '../../src/app/processors/PitLaneProcessor';
import { parseSession, telemetryFrom } from './processorInputs';
import { validateReplay, type ReplayProbe } from './validator';
import type { PitLaneTrackData } from '@irdashies/types';

export async function runPitLaneTape(
  path: string,
  trackId: string,
  expected?: { sha256: string; frameCount: number }
) {
  const detector = new PitLaneProcessor();
  const learned: Partial<PitLaneTrackData> = {};
  const probe: ReplayProbe<Partial<PitLaneTrackData> | null> = {
    name: 'pit-markers',
    schemaVersion: 1,
    variables: [
      'SessionTime',
      'SessionNum',
      'IsReplayPlaying',
      'CarIdxOnPitRoad',
      'CarIdxTrackSurface',
      'CarIdxLapDistPct',
    ],
    onSessionInfo(text) {
      detector.init(parseSession(text));
      expect(detector.trackId).toBe(trackId);
    },
    onDisconnect: () => detector.reset(),
    onFrame(frame) {
      const change = detector.onFrame(telemetryFrom(frame));
      if (change) Object.assign(learned, change);
      return change ?? null;
    },
  };
  const result = await validateReplay({
    path,
    expected,
    probes: [probe],
  });
  return { frames: result.metadata.frameCount, learned };
}
