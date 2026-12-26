import { useContext, useEffect, useMemo } from 'react';
import type {
  PitLaneBridge,
  PitLaneCalibration,
  PitLaneTrackData,
  SavedPitLaneData,
} from '@irdashies/types';
import { DemoModeContext } from '@irdashies/frontend/widgetDemo/demoable';
import { loadLovelyPitLane } from '@irdashies/utils/trackData';
import logger from '@irdashies/utils/logger';
import { useSessionStore } from '../SessionStore/SessionStore';
import { usePitLaneStore } from './PitLaneStore';

export function resolvePitLane(
  lovely: PitLaneTrackData | null,
  saved: SavedPitLaneData | null
): PitLaneTrackData {
  return {
    pitEntryPct:
      (saved?.pitEntrySource ? saved.pitEntryPct : null) ??
      lovely?.pitEntryPct ??
      saved?.pitEntryPct ??
      null,
    pitExitPct:
      (saved?.pitExitSource ? saved.pitExitPct : null) ??
      lovely?.pitExitPct ??
      saved?.pitExitPct ??
      null,
  };
}

/** Apply the bundled default immediately and follow confirmed changes from main. */
export const usePitLaneDetection = (
  bridge: PitLaneBridge | Promise<PitLaneBridge>
) => {
  const trackId = useSessionStore(
    (state) => state.session?.WeekendInfo?.TrackID?.toString() ?? null
  );
  const trackName = useSessionStore(
    (state) => state.session?.WeekendInfo?.TrackName
  );
  const demo = useContext(DemoModeContext);
  const lovely = useMemo(
    () => (!demo && trackName ? loadLovelyPitLane(trackName) : null),
    [demo, trackName]
  );
  useEffect(() => {
    let cancelled = false;
    let unsubscribeReset: (() => void) | undefined;
    let knownRevision = -1;
    let knownSourceId: string | null = null;

    if (!trackId) {
      usePitLaneStore.getState().reset();
      return;
    }
    usePitLaneStore.getState().setCurrentTrack(trackId, lovely, -1);

    const connect = async () => {
      const resolved = await bridge;
      if (cancelled) return;
      const apply = (calibration: PitLaneCalibration) => {
        if (
          cancelled ||
          calibration.trackId !== trackId ||
          (calibration.sourceId === knownSourceId &&
            calibration.revision <= knownRevision)
        )
          return;
        knownRevision = calibration.revision;
        knownSourceId = calibration.sourceId;
        usePitLaneStore
          .getState()
          .setCurrentTrack(
            trackId,
            resolvePitLane(lovely, calibration.data),
            knownRevision,
            knownSourceId
          );
      };
      // Subscribe before loading: a reset that overtakes the load wins by revision.
      unsubscribeReset = window.channelBridge?.subscribe(
        'pit-lane.reset',
        apply
      );
      const sourceBeforeRead = knownSourceId;
      const calibration = await resolved.getPitLaneData(trackId);
      if (
        sourceBeforeRead === knownSourceId ||
        calibration.sourceId === knownSourceId
      )
        apply(calibration);
    };
    void connect().catch((error) =>
      logger.error('Failed to load pit lane calibration', error)
    );
    return () => {
      cancelled = true;
      unsubscribeReset?.();
    };
  }, [trackId, lovely, bridge]);
};
