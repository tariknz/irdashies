import { describe, expect, it } from 'vitest';
import { runPitLaneTape } from './pitLaneReplayHarness';
import metadata from '../../test-data/telemetry/ai-race-10min.json';

describe.skipIf(process.env.IRDASHIES_TEST_CURATED_REPLAY !== '1')(
  'pit calibration on the curated Road America tape',
  () => {
    it('does not promote the only crossing, by pace car 64', async () => {
      expect(
        await runPitLaneTape('test-data/telemetry/ai-race-10min.irdt', '18', {
          sha256: metadata.sha256,
          frameCount: metadata.frameCount,
        })
      ).toEqual({
        frames: 36000,
        learned: {},
      });
    }, 120_000);
  }
);
