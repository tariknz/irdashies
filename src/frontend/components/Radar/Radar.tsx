import { useEffect, useMemo, useState } from 'react';
import { useDashboard, useSessionVisibility } from '@irdashies/context';
import { RadarDisplay } from './components/RadarDisplay';
import { useRadarSettings } from './hooks/useRadarSettings';
import { useRadarScene } from './hooks/useRadarScene';
import { nearestDistance, nextAutoHideVisible } from './radarModel';
import { hazardWanted, type RadarStyle } from './radarDraw';
import { radarStyleFrom } from './radarStyle';
import { isOvalTrack } from '@irdashies/domain/radar/radarProfile';

export const Radar = () => {
  const settings = useRadarSettings();
  const { isDemoMode } = useDashboard();
  const sessionVisible = useSessionVisibility(settings.sessionVisibility);
  const {
    snapshot,
    frame,
    appearance,
    geometry,
    focusSize,
    metric,
    trackType,
  } = useRadarScene(settings, sessionVisible);

  // On an oval a car can come by on either side, so no corner guess there.
  const cornerSide = !isOvalTrack(trackType);
  const dive = useMemo(
    () => ({
      enabled: settings.showDiveWarning,
      minClosingKmh: settings.diveMinClosingKmh,
      warnSeconds: settings.diveWarnSeconds,
      cornerSide,
    }),
    [
      settings.showDiveWarning,
      settings.diveMinClosingKmh,
      settings.diveWarnSeconds,
      cornerSide,
    ]
  );

  const style: RadarStyle = useMemo(
    () =>
      radarStyleFrom(
        settings,
        { length: focusSize.length, width: focusSize.width },
        metric
      ),
    [settings, focusSize.length, focusSize.width, metric]
  );

  // A hazard in range brings the radar up like a car close by would.
  const hazardShown = (frame.hazards ?? []).some((hazard) =>
    hazardWanted(hazard, style)
  );
  const nearest = hazardShown ? 0 : nearestDistance(frame.cars);
  // Hysteresis needs the last answer, so it is derived while rendering.
  const [autoVisible, setAutoVisible] = useState(false);
  const nextAutoVisible = nextAutoHideVisible(autoVisible, nearest, {
    showDistance: settings.showDistance,
    hideDistance: settings.hideDistance,
    range: settings.range,
    carLength: settings.carLength,
  });
  if (nextAutoVisible !== autoVisible) setAutoVisible(nextAutoVisible);

  const onTrackOk = !settings.showOnlyWhenOnTrack || snapshot.isOnTrack;
  const inPitBox = settings.hideInPitBox && snapshot.focusInPitBox;
  const visible =
    isDemoMode ||
    (sessionVisible &&
      onTrackOk &&
      !inPitBox &&
      (!settings.autoHide || autoVisible));

  // Keep painting through the fade-out, then stop.
  const fadeMs = Math.max(0, settings.fadeSeconds * 1000);
  const [painting, setPainting] = useState(visible);
  useEffect(() => {
    if (visible) {
      setPainting(true);
      return;
    }
    const timer = setTimeout(() => setPainting(false), fadeMs);
    return () => clearTimeout(timer);
  }, [visible, fadeMs]);

  if (!isDemoMode && !sessionVisible) return null;

  return (
    <div
      className="w-full h-full"
      style={{
        opacity: visible ? 1 : 0,
        transition: `opacity ${fadeMs}ms ease-out`,
      }}
    >
      {(visible || painting) && (
        <RadarDisplay
          frame={frame}
          appearance={appearance}
          geometry={geometry}
          style={style}
          active={visible || painting}
          extrapolationS={settings.tuning.extrapolationS}
          laneGapM={settings.tuning.laneGapM}
          dive={dive}
        />
      )}
    </div>
  );
};
