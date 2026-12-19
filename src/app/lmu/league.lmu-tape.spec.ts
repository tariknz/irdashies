import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { League, Session, Telemetry } from '@irdashies/types';
import type { NativeLmu } from './native';
import { mapLmuTelemetry } from './mapTelemetry';
import { mapLmuSession } from './mapSession';
import { createLmuLapDistanceState } from './lapDistance';
import { createLmuOpponentLapDistanceState } from './opponentLapDistance';
import { createLeagueReplayHarness } from '../../../tools/telemetry-replay/leagueReplayHarness';

const addonPath = path.resolve('build/Release/lmu_tape_node.node');
const tapePath = path.resolve('test-data/telemetry/lmu-session.lmudt');
const available =
  fs.existsSync(addonPath) &&
  fs.existsSync(tapePath) &&
  fs.statSync(tapePath).size > 1024;

const REPLAY_TIMEOUT_MS = 600_000;

const escapeRegExp = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const leagueFor = (session: Session): League => {
  const drivers = (session.DriverInfo?.Drivers ?? []).filter(
    (driver) => !driver.CarIsPaceCar && !driver.IsSpectator
  );
  const fastest = [...drivers].sort(
    (a, b) => b.CarClassRelSpeed - a.CarClassRelSpeed
  )[0];
  const numbers = drivers
    .filter((driver) => driver.CarClassID !== fastest?.CarClassID)
    .map((driver) => Number(driver.CarNumber))
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  const player = drivers.find(
    (driver) => driver.CarIdx === session.DriverInfo?.DriverCarIdx
  );
  return {
    id: 'lmu-replay-check',
    name: 'LMU replay check',
    classes: [
      { id: 'pro', name: 'Pro', color: '#dc2626', speed: 102 },
      { id: 'am', name: 'Am', color: '#3b82f6', speed: 101 },
    ],
    rules: [
      ...(player
        ? [
            {
              id: 'player',
              conditions: [
                { type: 'driver' as const, value: String(player.UserName) },
              ],
              classId: 'pro',
              nickname: 'Me',
            },
          ]
        : []),
      {
        id: 'numbers',
        conditions: [
          {
            type: 'carNumberRange' as const,
            min: numbers[0] ?? 0,
            max: numbers[Math.floor(numbers.length / 2)] ?? 0,
          },
        ],
        classId: 'pro',
      },
    ],
    ignoreRules: fastest
      ? [
          {
            id: 'fastest-class',
            conditions: [
              {
                type: 'carClass',
                value: `^${escapeRegExp(String(fastest.CarClassShortName))}$`,
              },
            ],
          },
        ]
      : [],
    fallback: 'class',
    fallbackClassId: 'am',
  };
};

/** At 100x, one second of wall time is 100 s of recording without a frame. */
const TAPE_END_CONFIRM_MS = 1_000;

describe.skipIf(!available)('League mode over the recorded LMU race', () => {
  beforeAll(() => {
    vi.stubEnv('IRDASHIES_LMU_REPLAY', tapePath);
    vi.stubEnv('IRDASHIES_LMU_REPLAY_SPEED', '100');
    vi.stubEnv('IRDASHIES_LMU_REPLAY_LOOP', '0');
  });

  afterAll(() => {
    vi.unstubAllEnvs();
  });

  it(
    'keeps the real race underneath and a consistent league view on top',
    () => {
      const { LmuSdkNode } = createRequire(import.meta.url)(addonPath) as {
        LmuSdkNode: typeof NativeLmu;
      };
      const sdk = new LmuSdkNode();
      const lapDistanceState = createLmuLapDistanceState();
      const opponentLapDistanceState = createLmuOpponentLapDistanceState();
      let harness: ReturnType<typeof createLeagueReplayHarness> | undefined;
      const deadline = Date.now() + REPLAY_TIMEOUT_MS - 20_000;
      let finished = false;
      // A recorded disconnect is reported once and playback carries on. The
      // end of the tape and a read error both stay down; only an ended tape
      // then refuses to start again.
      let downSince: number | null = null;
      let needSession = true;

      expect(sdk.start()).toBe(true);
      try {
        while (Date.now() < deadline) {
          const rawSession = needSession ? sdk.readSession() : null;
          const raw = rawSession ?? sdk.read();
          if (!raw.running) {
            if (!harness) continue;
            downSince ??= Date.now();
            if (Date.now() - downSince < TAPE_END_CONFIRM_MS) continue;
            sdk.stop();
            finished = !sdk.start();
            break;
          }
          if (downSince !== null) {
            downSince = null;
            harness?.disconnect();
            needSession = true;
            continue;
          }
          if (rawSession) {
            const session = mapLmuSession(rawSession);
            harness ??= createLeagueReplayHarness(leagueFor(session));
            harness.session(session);
            needSession = false;
          }
          if (!harness) continue;
          const telemetry = mapLmuTelemetry(
            raw,
            lapDistanceState,
            opponentLapDistanceState
          );
          const time = Number(telemetry.SessionTime?.value?.[0] ?? 0);
          harness.frame(telemetry, { ...telemetry } as Telemetry, time * 1000);
        }
      } finally {
        sdk.stop();
      }
      if (!harness) throw new Error('The LMU tape gave no session');
      expect(
        finished,
        'the recording played to its end, without a read error'
      ).toBe(true);
      const result = harness.result();
      expect(result.frames).toBeGreaterThan(1000);
      expect(result.hiddenCount).toBeGreaterThan(0);
      expect(result.leagueClassCounts.Pro).toBeGreaterThan(1);
      expect(
        result.hiddenLeaderFrames,
        JSON.stringify(result, null, 2)
      ).toBeGreaterThan(0);
      expect(result.failures, JSON.stringify(result, null, 2)).toEqual([]);
    },
    REPLAY_TIMEOUT_MS
  );
});
