import {
  IncidentType,
  type FuelCalculatorBridge,
  type Incident,
  type LapTraceBridge,
  type LapTraceRecord,
  type RaceControlBridge,
  type Session,
  type LapTraceCarKey,
} from '@irdashies/types';
import { makeSyntheticLapTrace } from '../lapTrace/syntheticLap';

/** Browser-only sample storage. Nothing is written to disk or sent to the sim. */
export function createPreviewStorage() {
  let session: Session | null = null;
  const traces = new Map<string, LapTraceRecord | null>();
  const referenceCallbacks = new Set<() => void>();
  const clearCallbacks = new Set<() => void>();
  const clearOptimalCallbacks = new Set<(key: LapTraceCarKey) => void>();
  let incidentsCleared = false;

  // Fuel demos render their widget-owned fixture and never run the recorder.
  const fuel: FuelCalculatorBridge = {
    getHistoricalLaps: async () => [],
    saveLap: async () => undefined,
    clearHistory: async () => undefined,
    clearAllHistory: async () => undefined,
    getQualifyMax: async () => null,
    saveQualifyMax: async () => undefined,
    startNewLog: async () => undefined,
    logData: async () => undefined,
  };

  const lapTrace: LapTraceBridge = {
    getLapTrace: async (trackId, carPath, kind) => {
      const key = `${trackId}:${carPath}:${kind}`;
      if (!traces.has(key) && kind === 'best') {
        const trackLengthM =
          parseFloat(session?.WeekendInfo?.TrackLength ?? '5') * 1000;
        traces.set(key, {
          ...makeSyntheticLapTrace({
            trackId,
            carPath,
            trackLengthM,
            cornerApexesM: [0.13, 0.3, 0.5, 0.65, 0.8, 0.92].map(
              (pct) => pct * trackLengthM
            ),
          }),
          trackConfigName: session?.WeekendInfo?.TrackConfigName ?? '',
        });
      }
      return structuredClone(traces.get(key) ?? null);
    },
    saveLapTrace: async (trackId, carPath, kind, record) => {
      traces.set(`${trackId}:${carPath}:${kind}`, structuredClone(record));
    },
    clearLapTrace: async (trackId, carPath, kind) => {
      traces.set(`${trackId}:${carPath}:${kind}`, null);
    },
    pickAndParseIbtLap: async () => null,
    pickGarage61Csv: async () => null,
    fetchLapTraceFromGarage61: async () => {
      throw new Error('Import reference laps in the irDashies app.');
    },
    notifyReferenceUpdated: () => referenceCallbacks.forEach((cb) => cb()),
    onReferenceUpdated: (cb) => {
      referenceCallbacks.add(cb);
      return () => referenceCallbacks.delete(cb);
    },
    requestClearBestLap: () => clearCallbacks.forEach((cb) => cb()),
    onClearBestLap: (cb) => {
      clearCallbacks.add(cb);
      return () => clearCallbacks.delete(cb);
    },
    requestClearOptimalLap: async (key) => {
      traces.set(`${key.trackId}:${key.carPath}:optimal`, null);
      clearOptimalCallbacks.forEach((cb) => cb(key));
      return true;
    },
    onClearOptimalLap: (cb) => {
      clearOptimalCallbacks.add(cb);
      return () => clearOptimalCallbacks.delete(cb);
    },
    getCurrentBestLapInfo: async () => {
      const driver = session?.DriverInfo?.Drivers.find(
        (d) => d.CarIdx === session?.DriverInfo.DriverCarIdx
      );
      if (!session || !driver) return null;
      return {
        trackId: session.WeekendInfo.TrackID,
        carPath: driver.CarPath,
        trackName: session.WeekendInfo.TrackDisplayName,
        carName: driver.CarScreenName,
        hasBest:
          traces.get(
            `${session.WeekendInfo.TrackID}:${driver.CarPath}:best`
          ) !== null,
        hasSessionBest: false,
        sessionBestKey: null,
        hasOptimal:
          (traces.get(
            `${session.WeekendInfo.TrackID}:${driver.CarPath}:optimal`
          ) ?? null) !== null,
      };
    },
    getGarage61SearchInfo: async () => null,
    getDetectedCorners: async () => null,
    saveDetectedCorners: async () => undefined,
    getSessionBestLap: async () => null,
    clearSessionBest: async () => false,
  };

  const raceControl: RaceControlBridge = {
    getIncidents: async () => {
      const race = session?.SessionInfo?.Sessions.find(
        (s) => s.SessionType === 'Race'
      );
      const drivers =
        session?.DriverInfo?.Drivers.filter((d) => !d.CarIsPaceCar).slice(
          0,
          3
        ) ?? [];
      const types = [
        IncidentType.OffTrack,
        IncidentType.PitEntry,
        IncidentType.Slowdown,
      ];
      const incidents: Incident[] = incidentsCleared
        ? []
        : drivers.map((driver, i) => ({
            id: `preview-${i}`,
            carIdx: driver.CarIdx,
            driverName: driver.UserName,
            carNumber: driver.CarNumber,
            teamName: driver.TeamName,
            sessionNum: race?.SessionNum ?? 0,
            sessionTime: 540 + i * 15,
            lapNum: 3,
            replayFrameNum: 0,
            type: types[i],
            lapDistPct: 0.2 + i * 0.15,
            timestamp: i * 15000,
          }));
      return {
        sessionId: String(session?.WeekendInfo?.SubSessionID ?? ''),
        incidents,
      };
    },
    replayIncident: async () => undefined,
    replayPitStop: async () => undefined,
    focusDriver: async () => undefined,
    switchCamera: async () => undefined,
    clearIncidents: async () => {
      incidentsCleared = true;
    },
    showGantryWindow: async () => false,
  };

  return {
    fuel,
    lapTrace,
    raceControl,
    updateSession: (value: Session) => {
      session = value;
    },
  };
}
