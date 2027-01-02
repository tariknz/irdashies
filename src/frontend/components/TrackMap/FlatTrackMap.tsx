import { useDriverProgress } from './hooks/useDriverProgress';
import { useFlatTrackMapSettings } from './hooks/useFlatTrackMapSettings';
import { useHighlightColor } from './hooks/useHighlightColor';
import { useTrackId } from './hooks/useTrackId';
import { usePitExitMarker } from './hooks/usePitExitMarker';
import { FlatTrackMapCanvas } from './FlatTrackMapCanvas';
import { useSessionTrackDrawing } from '@irdashies/domain/track';
import {
  useSessionVisibility,
  useTrackStateSnapshot,
} from '@irdashies/context';
import { useDriverLivePositions } from '@irdashies/domain';
import { useT } from '@irdashies/i18n';

const debug = import.meta.env.DEV || import.meta.env.MODE === 'storybook';

/** Redraw rate for a map docked in the Gantry, which shares the GPU with the overlays. */
const EMBEDDED_MAX_FPS = 30;

export const FlatTrackMap = ({ embedded = false }: { embedded?: boolean }) => {
  const t = useT('widgets/flatmap');
  const trackId = useTrackId();
  const { drivers: driversTrackData } = useDriverProgress();
  const settings = useFlatTrackMapSettings();
  const highlightColor = useHighlightColor();
  const isOnTrack = useTrackStateSnapshot()?.isOnTrack;
  const driverLivePositions = useDriverLivePositions({
    enabled: (settings?.displayMode ?? 'carNumber') === 'livePosition',
  });
  const pitExit = usePitExitMarker(settings?.pitExitEstimate);

  const sessionVisible = useSessionVisibility(settings?.sessionVisibility);
  const trackDrawing = useSessionTrackDrawing(
    sessionVisible && (!settings?.showOnlyWhenOnTrack || isOnTrack)
      ? trackId
      : undefined
  );

  if (!sessionVisible) return <></>;

  if (settings?.showOnlyWhenOnTrack && !isOnTrack) {
    return <></>;
  }

  if (!trackId || !trackDrawing) {
    return debug ? (
      <div className="w-full h-full flex items-center justify-center text-white">
        <p>{t('noTrackData')}</p>
      </div>
    ) : (
      <></>
    );
  }

  return (
    <div className="w-full h-full">
      <FlatTrackMapCanvas
        trackDrawing={trackDrawing}
        drivers={driversTrackData}
        highlightColor={
          settings?.useHighlightColor ? highlightColor : undefined
        }
        invertLeaderColor={settings?.invertLeaderColor ?? false}
        showCarNumbers={settings?.showCarNumbers ?? true}
        displayMode={settings?.displayMode ?? 'carNumber'}
        driverCircleSize={settings?.driverCircleSize ?? 40}
        playerCircleSize={settings?.playerCircleSize ?? 40}
        trackmapFontSize={settings?.trackmapFontSize ?? 100}
        trackLineWidth={settings?.trackLineWidth ?? 20}
        trackOutlineWidth={settings?.trackOutlineWidth ?? 40}
        invertTrackColors={settings?.invertTrackColors ?? false}
        driverLivePositions={driverLivePositions}
        maxFps={embedded ? EMBEDDED_MAX_FPS : undefined}
        pitExit={pitExit}
      />
    </div>
  );
};
