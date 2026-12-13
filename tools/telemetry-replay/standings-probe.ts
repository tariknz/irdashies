import { parseSession, telemetryFrom } from './processorInputs';
import type { StandingsSnapshot } from '@irdashies/types';
import { StandingsProcessor } from '../../src/app/processors/StandingsProcessor';
import type { ReplayProbe } from './validator';
import { rateLimited } from './rateLimited';

export const createStandingsProbe = (): ReplayProbe<StandingsSnapshot> => {
  const processor = rateLimited(new StandingsProcessor());
  let checkpoint: string | undefined;
  let firstLapObserved = false;

  return {
    name: 'standings-state',
    schemaVersion: 1,
    variables: [
      'SessionTick',
      'CamCarIdx',
      'CarIdxEstTime',
      'CarIdxF2Time',
      'CarIdxPosition',
      'CarIdxClassPosition',
      'CarIdxBestLapTime',
      'CarIdxLastLapTime',
      'CarIdxLap',
      'CarIdxLapCompleted',
      'CarIdxLapDistPct',
      'CarIdxClass',
      'CarIdxOnPitRoad',
      'CarIdxSessionFlags',
      'CarIdxTireCompound',
      'CarIdxTrackSurface',
      'CarIdxP2P_Status',
      'CarIdxP2P_Count',
      'SessionUniqueID',
      'SessionNum',
      'SessionState',
      'SessionTime',
    ],
    onSessionInfo(sessionYaml) {
      processor.init(parseSession(sessionYaml));
    },
    onFrame(frame) {
      processor.onFrame(telemetryFrom(frame));
      const snapshot = processor.snapshot();
      checkpoint = undefined;
      if (!firstLapObserved && snapshot.carIdxLap.some((lap) => lap > 0)) {
        firstLapObserved = true;
        checkpoint = 'first-observed-lap';
      }
      return snapshot;
    },
    checkpoint() {
      return checkpoint;
    },
    onDisconnect() {
      processor.onLifecycle({ type: 'disconnect' });
    },
  };
};
