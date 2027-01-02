import { describe, expect, it } from 'vitest';
import { runPitLaneTape } from './pitLaneReplayHarness';

// Optional local endurance captures. Never open the user's calibration store.
describe.skipIf(process.env.IRDASHIES_TEST_PIT_TAPES !== '1')(
  'Road Atlanta pit crossings',
  () => {
    it.each(['fuel-test.irdt', 'fuel-test2.irdt'])(
      'confirms both lines on %s',
      async (path) => {
        const { learned, frames } = await runPitLaneTape(path, '127');
        console.info(path, frames, learned);
        expect(learned.pitEntryPct).toBeCloseTo(0.95735, 3);
        expect(learned.pitExitPct).toBeCloseTo(0.0883, 3);
      },
      240_000
    );
  }
);
