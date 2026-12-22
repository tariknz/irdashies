import { describe, expect, it } from 'vitest';
import { PitLaneProcessor } from '../../src/app/processors/PitLaneProcessor';
import { parseSession, telemetryFrom } from './processorInputs';
import metadata from '../../test-data/telemetry/ai-race-10min.json';
import { validateReplay, type ReplayProbe } from './validator';
import type { PitLaneTrackData } from '@irdashies/types';

async function runTape(path: string, trackId: string) {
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
    expected:
      trackId === '18'
        ? { sha256: metadata.sha256, frameCount: metadata.frameCount }
        : undefined,
    probes: [probe],
  });
  return { frames: result.metadata.frameCount, learned };
}

describe.skipIf(process.env.IRDASHIES_TEST_CURATED_REPLAY !== '1')(
  'pit calibration on the curated Road America tape',
  () => {
    it('does not promote the only crossing, by pace car 64', async () => {
      expect(
        await runTape('test-data/telemetry/ai-race-10min.irdt', '18')
      ).toEqual({
        frames: 36000,
        learned: {},
      });
    }, 120_000);
  }
);

// Optional local endurance captures. Never open the user's calibration store.
describe.skipIf(process.env.IRDASHIES_TEST_PIT_TAPES !== '1')(
  'Road Atlanta pit crossings',
  () => {
    it.each(['fuel-test.irdt', 'fuel-test2.irdt'])(
      'confirms both lines on %s',
      async (path) => {
        const { learned, frames } = await runTape(path, '127');
        console.info(path, frames, learned);
        expect(learned.pitEntryPct).toBeCloseTo(0.95735, 3);
        expect(learned.pitExitPct).toBeCloseTo(0.0883, 3);
      },
      240_000
    );
  }
);
