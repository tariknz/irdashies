import { ipcMain } from 'electron';
import { isArchivableSubSessionId, isTemporaryEvent } from '../eventHistory';
import type {
  Incident,
  DashboardLayout,
  Session,
  Telemetry,
} from '@irdashies/types';
import { getCurrentBridge, onBridgeChanged } from './iracingSdk/setup';
import {
  loadIncidents,
  clearIncidents,
  pruneOldSessions,
} from '../storage/incidentStorage';
import { onDashboardUpdated } from '../storage/dashboardEvents';
import {
  INCIDENT_THRESHOLD_BOUNDS,
  type IncidentThresholds,
} from '../../types/raceControl';
import { DEFAULT_INCIDENT_CAMERA_GROUP } from '../../types/widgetConfigs';
import logger from '../logger';

/** Small interface over IncidentRuntime — keeps this bridge decoupled from
 * processor internals while still reaching updateThresholds/session state. */
export interface IncidentRuntimeHandle {
  onSession: (session: Session) => void;
  onFrame: (frame: Telemetry) => void;
  updateEnabled: (enabled: boolean) => void;
  updateThresholds: (thresholds: IncidentThresholds) => void;
  getCurrentSessionId: () => string;
  getTemporaryIncidents: () => Incident[];
  clearTemporaryIncidents: () => void;
  onSessionIdChanged: (cb: (sessionId: string) => void) => () => void;
}

/** Whether the archive for the current SubSessionID may be shown. */
export interface ArchiveAccess {
  incidentDirectory?: () => string | undefined;
  canReadArchive: (eventId: string) => boolean;
}

const ALWAYS_READABLE: ArchiveAccess = { canReadArchive: () => true };

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const thresholdKeys: (keyof IncidentThresholds)[] = [
  'slowSpeedThreshold',
  'slowDurationSeconds',
  'impactDecelKmhPerSec',
  'impactMinSpeed',
  'offTrackDurationSeconds',
  'pitEntryDurationSeconds',
  'cooldownSeconds',
];

const isValidThresholds = (value: unknown): value is IncidentThresholds => {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return thresholdKeys.every((key) => {
    const threshold = candidate[key];
    const bounds = INCIDENT_THRESHOLD_BOUNDS[key];
    return (
      isFiniteNumber(threshold) &&
      threshold >= bounds.min &&
      threshold <= bounds.max
    );
  });
};

const isValidRetention = (value: unknown): value is 'all' | 5 | 10 | 20 =>
  value === 'all' || value === 5 || value === 10 || value === 20;

const isValidCarNumber = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 8;

interface ReplayIncidentPayload {
  sessionTime: number;
  sessionNum: number;
  carNumber: string;
  carIdx?: number;
  driverName?: string;
  type?: string;
}

const isValidReplayIncident = (
  value: unknown
): value is ReplayIncidentPayload => {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    isFiniteNumber(candidate.sessionTime) &&
    isFiniteNumber(candidate.sessionNum) &&
    isValidCarNumber(candidate.carNumber)
  );
};

const isValidReplaySeconds = (value: unknown): value is number =>
  isFiniteNumber(value) && value >= 0 && value <= 300;

const PIT_STOP_CAMERA_GROUP = 'Far Chase';

/**
 * iRacing camera groups are numbered from 1, and `CameraSwitchNum` treats
 * group 0 as "leave the camera group alone" — which is why passing 0 switched
 * the car but kept whatever camera was already selected. Resolve the
 * configured group by name against the session's own list, and fall back to 0
 * (unchanged) when the track or car does not offer it.
 */
export const resolveCameraGroupNum = (
  session: Session | undefined,
  groupName: string | undefined
): number => {
  if (!groupName) return 0;
  const wanted = groupName.trim().toLowerCase();
  if (!wanted) return 0;
  const groups = session?.CameraInfo?.Groups;
  if (!Array.isArray(groups)) return 0;
  const match = groups.find(
    (group) => group?.GroupName?.trim().toLowerCase() === wanted
  );
  return isFiniteNumber(match?.GroupNum) && match.GroupNum > 0
    ? match.GroupNum
    : 0;
};

const isSessionCameraGroup = (
  session: Session | undefined,
  groupNum: unknown
): groupNum is number => {
  if (!Number.isInteger(groupNum) || (groupNum as number) <= 0) return false;
  const groups = session?.CameraInfo?.Groups;
  return (
    Array.isArray(groups) &&
    groups.some((group) => group?.GroupNum === groupNum)
  );
};

/** The camera's car, else the player's car; undefined when neither is known. */
const resolveWatchedCarNumber = (
  session: Session | undefined,
  watchedCarIdx: number | undefined
): string | undefined => {
  const drivers = session?.DriverInfo?.Drivers;
  if (!Array.isArray(drivers)) return undefined;
  const carNumberAt = (carIdx: unknown) => {
    if (!isFiniteNumber(carIdx) || carIdx < 0) return undefined;
    const carNumber = drivers.find(
      (driver) => driver?.CarIdx === carIdx
    )?.CarNumber;
    return isValidCarNumber(carNumber) ? carNumber : undefined;
  };
  return (
    carNumberAt(watchedCarIdx) ?? carNumberAt(session?.DriverInfo?.DriverCarIdx)
  );
};

export const setupRaceControlBridge = (
  runtime: IncidentRuntimeHandle,
  initialDashboard?: DashboardLayout,
  archive: ArchiveAccess = ALWAYS_READABLE,
  onBeforeReplayJump?: () => boolean | undefined
) => {
  let retention: 'all' | 5 | 10 | 20 = 'all';
  let cameraGroupName: string = DEFAULT_INCIDENT_CAMERA_GROUP;
  let latestSession: Session | undefined;
  let watchedCarIdx: number | undefined;

  const applyRetention = (value: 'all' | 5 | 10 | 20) => {
    retention = value;
    void pruneOldSessions(value).catch((err) =>
      logger.error('[RaceControl] Failed to prune old sessions:', err)
    );
  };

  runtime.onSessionIdChanged((sessionId) => {
    if (
      !isArchivableSubSessionId(sessionId) ||
      !archive.canReadArchive(sessionId)
    )
      return;
    void pruneOldSessions(retention).catch((err) =>
      logger.error('[RaceControl] Failed to prune old sessions:', err)
    );
  });

  const applyDashboard = (dashboard: DashboardLayout | undefined) => {
    const widget = dashboard?.widgets.find((w) => w.id === 'gantry');
    // The broadcast events overlay shows the same incidents, so either widget
    // turns detection on. Thresholds still come from the Gantry settings.
    const events = dashboard?.widgets.find((w) => w.id === 'broadcastevents');
    runtime.updateEnabled(!!(widget?.enabled || events?.enabled));
    const config = widget?.config;
    if (!config) return;
    if (isValidThresholds(config)) {
      runtime.updateThresholds(config);
    } else {
      logger.warn(
        '[RaceControl] Saved Gantry thresholds are invalid; keeping defaults'
      );
    }
    if (isValidRetention(config.sessionRetention)) {
      applyRetention(config.sessionRetention);
    }
    cameraGroupName =
      typeof config.incidentCameraGroup === 'string' &&
      config.incidentCameraGroup.trim()
        ? config.incidentCameraGroup
        : DEFAULT_INCIDENT_CAMERA_GROUP;
  };

  applyDashboard(initialDashboard);
  onDashboardUpdated(applyDashboard);

  let unsubscribeSession: (() => void) | undefined;
  let unsubscribeTelemetry: (() => void) | undefined;

  const wireToTelemetryBridge = () => {
    unsubscribeSession?.();
    unsubscribeTelemetry?.();

    // The cached session belongs to the bridge being replaced. Its camera group
    // numbers are session-specific, so keeping it across a swap - toggling demo
    // mode, or the SDK reconnecting - would resolve a group name against the
    // previous session until the new bridge publishes. Clearing it falls back
    // to group 0, which leaves the camera alone.
    latestSession = undefined;
    watchedCarIdx = undefined;

    const bridge = getCurrentBridge();
    if (!bridge) return;

    unsubscribeSession =
      bridge.onSessionData((session) => {
        // Kept so the incident buttons can resolve a camera group by name.
        latestSession = session;
        runtime.onSession(session);
      }) ?? undefined;
    unsubscribeTelemetry =
      bridge.onTelemetry((telemetry) => {
        const camCarIdx = telemetry.CamCarIdx?.value?.[0];
        watchedCarIdx = isFiniteNumber(camCarIdx) ? camCarIdx : undefined;
        runtime.onFrame(telemetry);
      }) ?? undefined;
  };

  wireToTelemetryBridge();
  onBridgeChanged(wireToTelemetryBridge);

  ipcMain.handle('raceControl:getIncidents', () => {
    const sessionId = runtime.getCurrentSessionId();
    if (!sessionId) return { sessionId: '', incidents: [] };
    // A replay irDashies did not record (or a SubSessionID 0 test replay)
    // must not show another event's log.
    if (!archive.canReadArchive(sessionId)) return { sessionId, incidents: [] };
    if (isTemporaryEvent(sessionId)) {
      return { sessionId, incidents: runtime.getTemporaryIncidents() };
    }
    if (!isArchivableSubSessionId(sessionId))
      return { sessionId, incidents: [] };
    const directory = archive.incidentDirectory?.();
    return (
      directory ? loadIncidents(sessionId, directory) : loadIncidents(sessionId)
    ).then((incidents) =>
      runtime.getCurrentSessionId() === sessionId &&
      directory === archive.incidentDirectory?.() &&
      archive.canReadArchive(sessionId)
        ? { sessionId, incidents }
        : { sessionId: '', incidents: [] }
    );
  });

  ipcMain.handle('raceControl:clearIncidents', () => {
    // Returned so the IPC reply waits for the delete; clearIncidents became
    // async, and without this the renderer could reload before it completed.
    const sessionId = runtime.getCurrentSessionId();
    if (!archive.canReadArchive(sessionId)) return undefined;
    if (isTemporaryEvent(sessionId)) return runtime.clearTemporaryIncidents();
    if (!isArchivableSubSessionId(sessionId)) return undefined;
    const directory = archive.incidentDirectory?.();
    return directory
      ? clearIncidents(sessionId, directory)
      : clearIncidents(sessionId);
  });

  ipcMain.handle('raceControl:focusDriver', (_event, carNumber: unknown) => {
    if (!isValidCarNumber(carNumber)) {
      logger.warn(
        '[RaceControl] Rejected invalid focusDriver carNumber:',
        carNumber
      );
      return;
    }
    const bridge = getCurrentBridge();
    if (!bridge) return;
    logger.info(`[RaceControl] focusDriver #${carNumber}`);
    bridge.changeCameraNumber(carNumber, 0, 0);
  });

  ipcMain.handle('raceControl:switchCamera', (_event, groupNum: unknown) => {
    if (!isSessionCameraGroup(latestSession, groupNum)) {
      logger.warn(
        '[RaceControl] Rejected invalid switchCamera group:',
        groupNum
      );
      return;
    }
    const bridge = getCurrentBridge();
    if (!bridge) return;
    const carNumber = resolveWatchedCarNumber(latestSession, watchedCarIdx);
    if (carNumber === undefined) {
      logger.warn(
        `[RaceControl] switchCamera group ${groupNum} skipped: no car number for the watched car`
      );
      return;
    }
    logger.info(`[RaceControl] switchCamera #${carNumber} group=${groupNum}`);
    bridge.changeCameraNumber(carNumber, groupNum, 0);
  });

  const replayAt = (
    channel: string,
    target: unknown,
    seconds: unknown,
    groupName: string
  ) => {
    if (!isValidReplayIncident(target)) {
      logger.warn(`[RaceControl] Rejected invalid ${channel} payload`);
      return;
    }
    if (!isValidReplaySeconds(seconds)) {
      logger.warn(
        `[RaceControl] Rejected invalid ${channel} seconds:`,
        seconds
      );
      return;
    }
    const bridge = getCurrentBridge();
    if (!bridge) return;
    if (onBeforeReplayJump?.() === false) return;
    const targetTimeMs = Math.max(
      0,
      Math.round((target.sessionTime - seconds) * 1000)
    );
    const groupNum = resolveCameraGroupNum(latestSession, groupName);
    logger.info(
      `[RaceControl] ${channel} car=${target.carIdx ?? 'unknown'} (${target.driverName ?? 'unknown'} #${target.carNumber}) type=${target.type ?? 'unknown'} sessionTime=${target.sessionTime.toFixed(2)} sessionNum=${target.sessionNum} offset=-${seconds}s targetTimeMs=${targetTimeMs} cameraGroup=${groupName} num=${groupNum}`
    );
    bridge.changeCameraNumber(target.carNumber, groupNum, 0);
    bridge.triggerReplaySessionSearch(target.sessionNum, targetTimeMs);
  };

  ipcMain.handle(
    'raceControl:replayIncident',
    (_event, incident: unknown, seconds: unknown) =>
      replayAt('replayIncident', incident, seconds, cameraGroupName)
  );

  ipcMain.handle(
    'raceControl:replayPitStop',
    (_event, stop: unknown, seconds: unknown) =>
      replayAt('replayPitStop', stop, seconds, PIT_STOP_CAMERA_GROUP)
  );
};
