import { memo } from 'react';
import {
  sessionBarSelectors,
  trackStateSelectors,
  useSessionBarSelector,
  useTrackStateSelector,
  useThrottledWeather,
} from '@irdashies/context';
import { useWidgetVisibility } from '@irdashies/domain/widgetPresentation/useWidgetVisibility';
import { useWindSettings } from './hooks/useWindSettings';
import { WindDirection } from './WindDirection/WindDirection';

export const Wind = memo(() => {
  const settings = useWindSettings();
  const displayUnits = useSessionBarSelector(sessionBarSelectors.displayUnits);
  const isOnTrack = useTrackStateSelector(trackStateSelectors.isOnTrack);
  const visible = useWidgetVisibility(
    settings?.sessionVisibility,
    !settings?.showOnlyWhenOnTrack || !!isOnTrack
  );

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

  if (!visible) return null;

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
