import { memo } from 'react';
import {
  useDashboard,
  useSessionVisibility,
  sessionBarSelectors,
  trackStateSelectors,
  useSessionBarSelector,
  useTrackStateSelector,
  useThrottledWeather,
} from '@irdashies/context';
import { useWindSettings } from './hooks/useWindSettings';
import { WindDirection } from './WindDirection/WindDirection';

export const Wind = memo(() => {
  const { isDemoMode } = useDashboard();
  const settings = useWindSettings();
  const displayUnits = useSessionBarSelector(sessionBarSelectors.displayUnits);
  const isOnTrack = useTrackStateSelector(trackStateSelectors.isOnTrack);
  const isSessionVisible = useSessionVisibility(settings?.sessionVisibility);

  const unitSetting = settings?.units ?? 'auto';
  const isMetric =
    unitSetting === 'auto'
      ? displayUnits === undefined || displayUnits === 1
      : unitSetting === 'Metric';

  const weather = useThrottledWeather();
  const relativeWindDirection =
    (weather.windDirection ?? 0) - (weather.windYaw ?? 0);

  const containerClassName =
    'w-full h-full rounded-sm p-2 bg-slate-800/(--bg-opacity)';
  const containerStyle = {
    ['--bg-opacity' as string]: `${settings?.background?.opacity ?? 80}%`,
  };

  if (!isDemoMode && settings?.showOnlyWhenOnTrack && !isOnTrack) {
    return null;
  }

  if (!isDemoMode && !isSessionVisible) return <></>;

  return (
    <div className={containerClassName} style={containerStyle}>
      <WindDirection
        speedMs={weather.windVelocity}
        direction={relativeWindDirection}
        metric={isMetric}
      />
    </div>
  );
});
Wind.displayName = 'Wind';
