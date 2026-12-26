import { useMemo } from 'react';
import type { MapDriverStatusSnapshot } from '@irdashies/types';
import { useTrackId } from './hooks/useTrackId';
import { useDriverProgress } from './hooks/useDriverProgress';
import { useTrackMapSettings } from './hooks/useTrackMapSettings';
import { useHighlightColor } from './hooks/useHighlightColor';
import { useGhostSectorColors } from './hooks/useGhostSectorColors';
import { usePlayerIconImage } from './hooks/usePlayerIconImage';
import { usePitExitMarker } from './hooks/usePitExitMarker';
import { TrackCanvas } from './TrackCanvas';
import { useDriverLivePositions } from '@irdashies/domain';
import {
  useChannelSelector,
  useSessionVisibility,
  useTrackStateSnapshot,
  useSessionStore,
  useSectorColors,
  useSectorTimingStore,
} from '@irdashies/context';

const debug = import.meta.env.DEV || import.meta.env.MODE === 'storybook';

/** Redraw rate for a map docked in the Gantry, which shares the GPU with the overlays. */
const EMBEDDED_MAX_FPS = 30;

const NO_SECTORS: never[] = [];
const selectDriverStatus = (snapshot: MapDriverStatusSnapshot) =>
  snapshot.statusByCarIdx;

export const TrackMap = ({ embedded = false }: { embedded?: boolean }) => {
  const trackId = useTrackId();
  const { drivers: driversTrackData, identities } = useDriverProgress();
  const settings = useTrackMapSettings();
  const highlightColor = useHighlightColor();
  const isOnTrack = useTrackStateSnapshot()?.isOnTrack;
  const sessionSectorColors = useSectorColors();
  const ghostColors = useGhostSectorColors();
  const sectorColors = ghostColors ?? sessionSectorColors;
  const sectors =
    useSessionStore((s) => s.session?.SplitTimeInfo?.Sectors) ?? NO_SECTORS;
  const currentSectorIdx = useSectorTimingStore((s) => s.currentSectorIdx);
  // A new object each render would redraw the static track layer every update.
  const turnLabels = useMemo(
    () => ({
      enabled: settings?.turnLabels?.enabled ?? false,
      labelType: settings?.turnLabels?.labelType ?? 'both',
      highContrast: settings?.turnLabels?.highContrast ?? true,
      labelFontSize: settings?.turnLabels?.labelFontSize ?? 100,
    }),
    [
      settings?.turnLabels?.enabled,
      settings?.turnLabels?.labelType,
      settings?.turnLabels?.highContrast,
      settings?.turnLabels?.labelFontSize,
    ]
  );
  const playerIconEnabled = settings?.playerIcon?.enabled ?? false;
  const playerIconDataUrl = usePlayerIconImage(
    playerIconEnabled ? settings?.playerIcon?.fileName : undefined
  );
  const driverLivePositions = useDriverLivePositions({
    enabled: settings?.displayMode === 'livePosition',
  });
  const sessionVisible = useSessionVisibility(settings?.sessionVisibility);
  const showMap =
    sessionVisible && (!settings?.showOnlyWhenOnTrack || isOnTrack);
  const driverStatus = useChannelSelector(
    'map-driver-status.snapshot',
    selectDriverStatus,
    { enabled: !!trackId && !!showMap && settings?.showDriverStatus === true }
  );
  const pitExit = usePitExitMarker(settings?.pitExitEstimate);

  if (!trackId || !showMap) return <></>;

  return (
    <div className="w-full h-full">
      <TrackCanvas
        trackId={trackId}
        drivers={driversTrackData}
        driverIdentities={identities}
        turnLabels={turnLabels}
        showCarNumbers={settings?.showCarNumbers ?? true}
        showPitRoad={settings?.showPitRoad === true}
        driverStatus={driverStatus ?? undefined}
        displayMode={settings?.displayMode ?? 'carNumber'}
        invertTrackColors={settings?.invertTrackColors ?? false}
        driverCircleSize={settings?.driverCircleSize ?? 40}
        playerCircleSize={settings?.playerCircleSize ?? 40}
        trackmapFontSize={settings?.trackmapFontSize ?? 100}
        trackLineWidth={settings?.trackLineWidth ?? 20}
        trackOutlineWidth={settings?.trackOutlineWidth ?? 40}
        highlightColor={
          settings?.useHighlightColor ? highlightColor : undefined
        }
        invertLeaderColor={settings?.invertLeaderColor ?? false}
        isMinimalTrack={settings?.styling?.isMinimalTrack ?? false}
        isMinimalCar={settings?.styling?.isMinimalCar ?? false}
        sectors={settings?.sectorColoring?.enabled ? sectors : undefined}
        sectorColors={
          settings?.sectorColoring?.enabled ? sectorColors : undefined
        }
        currentSectorIdx={
          settings?.sectorColoring?.enabled ? currentSectorIdx : undefined
        }
        playerIconDataUrl={playerIconDataUrl}
        driverLivePositions={driverLivePositions}
        debug={debug}
        maxFps={embedded ? EMBEDDED_MAX_FPS : undefined}
        pitExit={pitExit}
      />
    </div>
  );
};
