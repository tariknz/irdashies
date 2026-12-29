import { ipcMain, shell } from 'electron';
import { randomUUID } from 'node:crypto';
import {
  clearPitLaneDataForTrack,
  getPitLaneDataForTrack,
  updatePitLaneDataForTrack,
  preparePitLaneDataFile,
  reloadPitLaneDataFile,
  isPitLaneDataEditing,
  resumePitLaneDataLearning,
} from '../storage/pitLaneData';
import { getCommunityPitMarkers } from '../storage/pitTimingCatalogue';
import { PitLaneProcessor } from '../processors/PitLaneProcessor';
import logger from '../logger';
import type {
  PitLaneBridge,
  SavedPitLaneData,
  Session,
  Telemetry,
} from '@irdashies/types';
import type { OverlayManager } from '../overlayManager';
import type { ChannelBus } from './channelBus';
import { mainText } from '../i18n/mainLanguage';
import { DEMO_PIT_LANE, DEMO_TRACK_ID } from '../demo/demoPitLane';

const isTrackId = (value: unknown): value is string =>
  typeof value === 'string' && /^[1-9]\d{0,9}$/.test(value);

const isUpdate = (
  value: unknown
): value is Parameters<PitLaneBridge['updatePitLaneData']>[1] =>
  value !== null &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.keys(value).length > 0 &&
  Object.entries(value).every(
    ([key, pct]) =>
      (key === 'pitEntryPct' || key === 'pitExitPct') &&
      (pct === null ||
        (typeof pct === 'number' &&
          Number.isFinite(pct) &&
          pct >= 0 &&
          pct <= 1))
  );

export type MainPitLaneBridge = PitLaneBridge & {
  refreshCalibrations(): Promise<void>;
  refreshCommunity(trackId: string): Promise<void>;
  onSession(session: Session): void;
  onFrame(frame: Telemetry): void;
  resetLearning(): void;
  drain(): Promise<void>;
};

/** One instance is shared by IPC and browser clients, including reset revisions. */
export const createPitLaneBridge = (
  overlayManager: Pick<
    OverlayManager,
    'getLatestSessionData' | 'getRunningState'
  >,
  channelBus: ChannelBus,
  isDemoMode: () => boolean = () => false
): MainPitLaneBridge => {
  const sourceId = randomUUID();
  const learner = new PitLaneProcessor();
  let generation = 0;
  const resetLearning = () => {
    generation++;
    learner.reset();
  };
  const revisions = new Map<string, number>();
  const registerTrack = (trackId: string): void => {
    if (!revisions.has(trackId)) {
      if (revisions.size >= 10000)
        throw new Error('Too many tracked calibration records.');
      revisions.set(trackId, 0);
    }
  };
  // A file reload changes several tracks at once. Keep reads, saves and resets
  // behind the same barrier so none can restore the pre-edit calibration.
  let pending: Promise<unknown> = Promise.resolve();
  const serialize = <Result>(
    operation: () => Promise<Result>
  ): Promise<Result> => {
    const next = pending.catch(() => undefined).then(operation);
    pending = next;
    return next;
  };
  const calibrationFor = async (trackId: string) =>
    isDemoMode()
      ? trackId === DEMO_TRACK_ID
        ? { ...DEMO_PIT_LANE }
        : null
      : getPitLaneDataForTrack(trackId);
  const communityFor = (id: string) =>
    isDemoMode() ? undefined : getCommunityPitMarkers(id);
  const publishReset = (
    trackId: string,
    data: Awaited<ReturnType<typeof calibrationFor>>
  ) => {
    registerTrack(trackId);
    const revision = (revisions.get(trackId) ?? 0) + 1;
    revisions.set(trackId, revision);
    channelBus.publish('pit-lane.reset', {
      trackId,
      sourceId,
      revision,
      data,
      community: communityFor(trackId),
    });
  };
  const currentTrack = () => {
    if (!overlayManager.getRunningState()) return null;
    const session = overlayManager.getLatestSessionData() as
      Session | undefined;
    const weekend = session?.WeekendInfo;
    const trackId = weekend?.TrackID?.toString();
    if (!isTrackId(trackId)) return null;
    return {
      trackId,
      trackName:
        weekend?.TrackDisplayName ||
        weekend?.TrackName ||
        mainText()('pitLane.track', { id: trackId }),
    };
  };

  return {
    resetLearning,
    onSession: (session) => learner.init(session),
    onFrame(frame) {
      const trackId = learner.trackId;
      if (!isTrackId(trackId) || isDemoMode() || isPitLaneDataEditing()) return;
      const update = learner.onFrame(frame);
      if (!update) return;
      const observed = generation;
      void serialize(async () => {
        if (
          generation !== observed ||
          learner.trackId !== trackId ||
          isDemoMode() ||
          isPitLaneDataEditing()
        )
          return;
        const saved = await getPitLaneDataForTrack(trackId);
        const changes: Partial<SavedPitLaneData> = {};
        if (update.pitEntryPct != null && saved?.pitEntrySource !== 'manual') {
          changes.pitEntryPct = update.pitEntryPct;
          changes.pitEntrySource = 'confirmed';
        }
        if (update.pitExitPct != null && saved?.pitExitSource !== 'manual') {
          changes.pitExitPct = update.pitExitPct;
          changes.pitExitSource = 'confirmed';
        }
        if (
          update.pitRoadEntryPct != null &&
          saved?.pitRoadEntrySource !== 'manual'
        ) {
          changes.pitRoadEntryPct = update.pitRoadEntryPct;
          changes.pitRoadEntrySource = 'confirmed';
        }
        if (
          update.pitRoadExitPct != null &&
          saved?.pitRoadExitSource !== 'manual'
        ) {
          changes.pitRoadExitPct = update.pitRoadExitPct;
          changes.pitRoadExitSource = 'confirmed';
        }
        if (!Object.keys(changes).length) return;
        if (await updatePitLaneDataForTrack(trackId, changes)) {
          publishReset(trackId, await calibrationFor(trackId));
        }
      }).catch((error) =>
        logger.error('Failed to save confirmed pit positions', error)
      );
    },
    async drain() {
      // The caller of each operation handles its error. Still flush earlier
      // successful saves when the last operation (e.g. a reload) failed.
      await pending.catch(() => undefined);
    },
    async getPitLaneData(trackId) {
      if (!isTrackId(trackId)) throw new TypeError('Invalid pit lane track ID');
      return serialize(async () => {
        registerTrack(trackId);
        return {
          trackId,
          sourceId,
          revision: revisions.get(trackId) ?? 0,
          data: await calibrationFor(trackId),
          community: communityFor(trackId),
        };
      });
    },
    async updatePitLaneData(trackId, data, revision, savedSourceId) {
      if (
        !isTrackId(trackId) ||
        !isUpdate(data) ||
        !Number.isSafeInteger(revision) ||
        revision < 0 ||
        typeof savedSourceId !== 'string'
      ) {
        throw new TypeError('Invalid pit lane update');
      }
      return serialize(async () => {
        registerTrack(trackId);
        if (
          savedSourceId !== sourceId ||
          revision !== (revisions.get(trackId) ?? 0)
        )
          return false;
        if (isDemoMode()) return true;
        return updatePitLaneDataForTrack(trackId, data);
      });
    },
    async getCurrentTrackPitLaneInfo() {
      const track = currentTrack();
      if (!track) return null;
      const data = await serialize(() => calibrationFor(track.trackId));
      return {
        ...track,
        hasCalibration:
          data?.pitEntryPct != null ||
          data?.pitExitPct != null ||
          data?.pitRoadEntryPct != null ||
          data?.pitRoadExitPct != null,
        learningPaused: isPitLaneDataEditing(),
      };
    },
    async resetPitLaneData(trackId) {
      if (!isTrackId(trackId)) throw new TypeError('Invalid pit lane track ID');
      await serialize(async () => {
        if (isDemoMode())
          throw new Error(
            'Turn off Demo Mode to reset a pit lane calibration.'
          );
        if (isPitLaneDataEditing())
          throw new Error(
            'Reload the calibration file before resetting while editing.'
          );
        if (currentTrack()?.trackId !== trackId)
          throw new Error('The current track changed. Refresh and try again.');
        await clearPitLaneDataForTrack(trackId);
        resetLearning();
        publishReset(trackId, null);
      });
    },
    async openPitLaneDataFile() {
      await serialize(async () => {
        const wasEditing = isPitLaneDataEditing();
        try {
          const filePath = await preparePitLaneDataFile();
          resetLearning();
          const error = await shell.openPath(filePath);
          if (error)
            throw new Error(
              'Could not open calibration file. Check your default JSON application.'
            );
        } catch (error) {
          if (!wasEditing) resumePitLaneDataLearning();
          throw error;
        }
      });
    },
    async reloadPitLaneDataFile() {
      await serialize(async () => {
        const wasEditing = isPitLaneDataEditing();
        const changes = new Map(
          (await reloadPitLaneDataFile()).map(({ trackId, data }) => [
            trackId,
            data,
          ])
        );
        resetLearning();
        // Invalidate late pre-editor saves, even for unchanged tracks.
        if (wasEditing)
          for (const trackId of revisions.keys()) {
            if (!changes.has(trackId))
              changes.set(trackId, await getPitLaneDataForTrack(trackId));
          }
        for (const [trackId, data] of changes) {
          publishReset(
            trackId,
            isDemoMode() ? await calibrationFor(trackId) : data
          );
        }
      });
    },
    async refreshCommunity(trackId) {
      if (!revisions.has(trackId) || isDemoMode()) return;
      await serialize(async () => {
        publishReset(trackId, await calibrationFor(trackId));
      });
    },
    async refreshCalibrations() {
      resetLearning();
      for (const [trackId, revision] of revisions) {
        revisions.set(trackId, revision + 1);
      }
      await serialize(async () => {
        for (const trackId of [...revisions.keys()]) {
          publishReset(trackId, await calibrationFor(trackId));
        }
      });
    },
  };
};

export const setupPitLaneBridge = (
  overlayManager: Parameters<typeof createPitLaneBridge>[0],
  channelBus: ChannelBus,
  isDemoMode?: () => boolean
): MainPitLaneBridge => {
  const bridge = createPitLaneBridge(overlayManager, channelBus, isDemoMode);
  ipcMain.handle('pitLane:getData', (_, trackId) =>
    bridge.getPitLaneData(trackId)
  );
  ipcMain.handle('pitLane:updateData', (_, trackId, data, revision, sourceId) =>
    bridge.updatePitLaneData(trackId, data, revision, sourceId)
  );
  ipcMain.handle('pitLane:getCurrentTrack', () =>
    bridge.getCurrentTrackPitLaneInfo()
  );
  ipcMain.handle('pitLane:resetData', (_, trackId) =>
    bridge.resetPitLaneData(trackId)
  );
  ipcMain.handle('pitLane:openFile', () => bridge.openPitLaneDataFile?.());
  ipcMain.handle('pitLane:reloadFile', () => bridge.reloadPitLaneDataFile?.());
  return bridge;
};
