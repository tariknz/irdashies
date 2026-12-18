import { resolve } from 'node:path';
import { stat } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import type { League } from '@irdashies/types';
import metadata from '../../test-data/telemetry/ai-race-10min.json';
import { TapeReader } from './tape';
import { parseSession, telemetryFrom } from './processorInputs';
import { validateReplay, type ReplayProbe } from './validator';
import { createLeagueReplayHarness } from './leagueReplayHarness';

const TAPE = resolve('test-data/telemetry/ai-race-10min.irdt');
const tapeAvailable = await stat(TAPE).then(
  (file) => file.size === metadata.fileBytes,
  () => false
);

const LEAGUE: League = {
  id: 'replay-check',
  name: 'Replay check',
  classes: [
    { id: 'pro', name: 'Pro', color: '#dc2626', speed: 102 },
    { id: 'am', name: 'Am', color: '#3b82f6', speed: 101 },
  ],
  rules: [
    {
      id: 'player',
      conditions: [{ type: 'driver', value: 'Tarik Alani' }],
      classId: 'pro',
      nickname: 'TA',
    },
    {
      id: 'numbers',
      conditions: [{ type: 'carNumberRange', min: 1, max: 20 }],
      classId: 'pro',
    },
  ],
  ignoreRules: [
    {
      id: 'gtp',
      conditions: [
        { type: 'carName', pattern: 'Hybrid|Cadillac|ARX|963|499P' },
      ],
    },
  ],
  fallback: 'class',
  fallbackClassId: 'am',
};

describe.skipIf(!tapeAvailable)(
  'League mode over the curated iRacing tape',
  () => {
    it('keeps the real race underneath and a consistent league view on top', async () => {
      const reader = await TapeReader.open(TAPE);
      const variables = [...reader.schema.variables.keys()];
      await reader.close();
      const harness = createLeagueReplayHarness(LEAGUE);
      const probe: ReplayProbe<number> = {
        name: 'league-replay',
        schemaVersion: 1,
        variables,
        onSessionInfo(yaml) {
          harness.session(parseSession(yaml));
        },
        onFrame(frame, context) {
          harness.frame(
            telemetryFrom(frame),
            telemetryFrom(frame),
            context.elapsedSeconds * 1000
          );
          return 0;
        },
        onDisconnect() {
          harness.disconnect();
        },
      };
      await validateReplay({ path: TAPE, probes: [probe] });
      const result = harness.result();
      console.log(JSON.stringify(result, null, 2));
      expect(result.frames).toBe(metadata.frameCount);
      expect(result.hiddenCount).toBeGreaterThan(0);
      expect(result.leagueClassCounts.Pro).toBeGreaterThan(1);
      expect(result.hiddenLeaderFrames).toBeGreaterThan(0);
      expect(result.failures).toEqual([]);
    }, 1_200_000);
  }
);
