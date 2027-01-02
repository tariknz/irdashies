import {
  sessionBarSelectors,
  trackStateSelectors,
  useSessionBarSelector,
  useTrackStateSelector,
  useThrottledWeather,
  useActiveSimulator,
} from '@irdashies/context';
import { useWidgetVisibility } from '@irdashies/domain/widgetPresentation/useWidgetVisibility';
import { useTrackTemperature } from './hooks/useTrackTemperature';
import { WeatherTemp } from './WeatherTemp/WeatherTemp';
import { WeatherTrackWetness } from './WeatherTrackWetness/WeatherTrackWetness';
import { WeatherTrackRubbered } from './WeatherTrackRubbered/WeatherTrackRubbered';
import { WindDirection } from './WindDirection/WindDirection';
import { useTrackRubberedState } from '@irdashies/domain/weather/useTrackRubberedState';
import { useWeatherSettings } from './hooks/useWeatherSettings';
import { WeatherHumidity } from './WeatherHumidity/WeatherHumidity';
import { WeatherPrecipitation } from './WeatherPrecipitation/WeatherPrecipitation';
import { useMemo } from 'react';
import { RoadHorizonIcon, ThermometerIcon } from '@phosphor-icons/react';
import { useT } from '@irdashies/i18n';

type WeatherColumnId =
  | 'trackTemp'
  | 'airTemp'
  | 'wind'
  | 'humidity'
  | 'precipitation'
  | 'wetness'
  | 'trackState';

export const Weather = () => {
  const t = useT('widgets/weather');
  const settings = useWeatherSettings();
  const displayUnits = useSessionBarSelector(sessionBarSelectors.displayUnits);
  const isOnTrack = useTrackStateSelector(trackStateSelectors.isOnTrack);
  const visible = useWidgetVisibility(
    settings?.sessionVisibility,
    !settings?.showOnlyWhenOnTrack || !!isOnTrack
  );
  // LMU simulates no wind: its wind vector is always zero, so the cell could
  // only ever show 0 with the arrow fixed on a headwind.
  const simulatesWind = useActiveSimulator() !== 'lmu';

  // Determine actual unit to use: auto uses iRacing's DisplayUnits setting
  const unitSetting = settings?.units ?? 'auto';
  const isMetric =
    unitSetting === 'auto' ? displayUnits === 1 : unitSetting === 'Metric';
  const actualUnit = isMetric ? 'Metric' : 'Imperial';

  // Weather telemetry - throttled to ~1 update/sec since weather data
  // changes slowly and doesn't need 60 FPS updates
  const weather = useThrottledWeather();

  const { trackTemp, airTemp } = useTrackTemperature({
    airTempUnit: actualUnit,
    trackTempUnit: actualUnit,
  });
  const trackRubbered = useTrackRubberedState();

  // Derived values
  const relativeWindDirection =
    (weather.windDirection ?? 0) - (weather.windYaw ?? 0);

  // Column ordering: depends ONLY on settings, NOT on telemetry data.
  // Settings change when the user edits config (very rare during a session).
  const displayOrder = settings?.displayOrder as string[] | undefined;
  const layout = settings?.layout ?? 'vertical';
  const horizontalMode = settings?.horizontalMode ?? 'compact';
  const componentVariant =
    layout === 'vertical'
      ? 'default'
      : horizontalMode === 'compact'
        ? 'compact'
        : 'inline';

  const visibleColumnIds = useMemo(() => {
    const allColumns: { id: WeatherColumnId; enabled: boolean }[] = [
      { id: 'trackTemp', enabled: settings?.trackTemp?.enabled ?? true },
      { id: 'airTemp', enabled: settings?.airTemp?.enabled ?? true },
      {
        id: 'wind',
        enabled: simulatesWind && (settings?.wind?.enabled ?? true),
      },
      { id: 'humidity', enabled: settings?.humidity?.enabled ?? true },
      {
        id: 'precipitation',
        enabled: settings?.precipitation?.enabled ?? true,
      },
      { id: 'wetness', enabled: settings?.wetness?.enabled ?? true },
      { id: 'trackState', enabled: settings?.trackState?.enabled ?? true },
    ];

    const enabledColumns = allColumns.filter((c) => c.enabled);

    if (!displayOrder) {
      return enabledColumns.map((c) => c.id);
    }

    const ordered = displayOrder.filter((id): id is WeatherColumnId =>
      enabledColumns.some((c) => c.id === id)
    );

    const remaining = enabledColumns
      .filter((c) => !displayOrder.includes(c.id))
      .map((c) => c.id);

    return [...ordered, ...remaining];
  }, [
    settings?.trackTemp?.enabled,
    settings?.airTemp?.enabled,
    settings?.wind?.enabled,
    simulatesWind,
    settings?.humidity?.enabled,
    settings?.precipitation?.enabled,
    settings?.wetness?.enabled,
    settings?.trackState?.enabled,
    displayOrder,
  ]);

  // Maps column ID to its memoized sub-component.
  // Sub-components are wrapped in React.memo(), so they bail out of
  // re-rendering unless their specific primitive props have changed.
  const renderColumn = (id: WeatherColumnId) => {
    switch (id) {
      case 'trackTemp':
        return (
          <WeatherTemp
            key={id}
            title={t('temperature.track')}
            value={trackTemp}
            icon={RoadHorizonIcon}
            variant={componentVariant}
          />
        );
      case 'airTemp':
        return (
          <WeatherTemp
            key={id}
            title={t('temperature.air')}
            value={airTemp}
            icon={ThermometerIcon}
            variant={componentVariant}
          />
        );
      case 'wind':
        return (
          <WindDirection
            key={id}
            speedMs={weather.windVelocity}
            direction={relativeWindDirection}
            metric={isMetric}
            variant={componentVariant}
          />
        );
      case 'humidity':
        return (
          <WeatherHumidity
            key={id}
            humidity={weather.humidity}
            variant={componentVariant}
          />
        );
      case 'precipitation':
        return (
          <WeatherPrecipitation
            key={id}
            precipitation={weather.precipitation}
            variant={componentVariant}
          />
        );
      case 'wetness':
        return (
          <WeatherTrackWetness
            key={id}
            trackMoisture={weather.trackMoisture}
            variant={componentVariant}
          />
        );
      case 'trackState':
        return (
          <WeatherTrackRubbered
            key={id}
            trackRubbered={trackRubbered}
            variant={componentVariant}
          />
        );
    }
  };

  if (!visible) return null;

  return (
    <div
      className="@container w-full rounded-sm p-2 bg-slate-800/(--bg-opacity)"
      style={{
        ['--bg-opacity' as string]: `${settings?.background?.opacity ?? 80}%`,
      }}
    >
      <div
        className={
          layout === 'horizontal'
            ? 'flex flex-row flex-wrap w-full gap-1'
            : 'flex flex-col w-full gap-2'
        }
      >
        {visibleColumnIds.map(renderColumn)}
      </div>
    </div>
  );
};
