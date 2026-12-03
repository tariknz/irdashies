import {
  LAP_TRACE_SCHEMA_VERSION,
  type LapTraceRecord,
  type SessionBestLap,
} from '@irdashies/types';
import { clearLapTrace, getLapTrace, saveLapTrace } from '../storage/lapTraces';
import logger from '../logger';
import {
  SessionBestLapHolder,
  type SessionBestLapPersistence,
} from './sessionBestLapHolder';

export const sessionBestLapRecord = (
  lap: SessionBestLap | null
): LapTraceRecord | null =>
  lap && {
    schemaVersion: LAP_TRACE_SCHEMA_VERSION,
    source: {
      kind: 'session',
      label: 'Session Best',
      importedAt: lap.recordedAt,
      driver: lap.driverName || undefined,
      car: lap.carName || undefined,
    },
    trackId: lap.trackId,
    trackConfigName: lap.trackConfigName,
    carPath: lap.carPath,
    trackLengthM: lap.trackLengthM,
    lapTimeSec: lap.lapTimeSec,
    samples: lap.samples,
    recordedAt: lap.recordedAt,
  };

export const sessionBestLapFromRecord = (
  record: LapTraceRecord | null
): SessionBestLap | null =>
  record && record.source.kind === 'session' && record.samples?.length > 1
    ? {
        carIdx: -1,
        driverName: record.source.driver ?? '',
        carName: record.source.car ?? '',
        lapTimeSec: record.lapTimeSec,
        trackId: record.trackId,
        trackConfigName: record.trackConfigName,
        carPath: record.carPath,
        trackLengthM: record.trackLengthM,
        samples: record.samples,
        recordedAt: record.recordedAt,
      }
    : null;

export const lapTraceSessionBestPersistence: SessionBestLapPersistence = {
  load: async (trackId, carRef) => {
    try {
      return sessionBestLapFromRecord(
        await getLapTrace(trackId, carRef, 'session')
      );
    } catch (error) {
      logger.warn('[Main] Failed to read the stored session best', error);
      return null;
    }
  },
  save: (trackId, carRef, lap) => {
    const record = sessionBestLapRecord(lap);
    if (!record) return;
    saveLapTrace(trackId, carRef, 'session', record).catch((error) =>
      logger.error('[Main] Failed to save the session best', error)
    );
  },
  remove: async (trackId, carRef) => {
    try {
      await clearLapTrace(trackId, carRef, 'session');
    } catch (error) {
      logger.error('[Main] Failed to delete the session best', error);
      throw error;
    }
  },
};

export const isSessionBestReadOnly = () =>
  Boolean(process.env.IRDASHIES_LMU_REPLAY);

const readOnlyPersistence: SessionBestLapPersistence = {
  load: lapTraceSessionBestPersistence.load,
  save: () => undefined,
  remove: () => undefined,
};

export const sessionBestLapHolder = new SessionBestLapHolder(
  isSessionBestReadOnly() ? readOnlyPersistence : lapTraceSessionBestPersistence
);
