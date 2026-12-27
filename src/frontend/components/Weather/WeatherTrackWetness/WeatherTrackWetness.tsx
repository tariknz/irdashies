import { DropIcon, SunIcon, WavesIcon } from '@phosphor-icons/react';
import { memo } from 'react';
import { useT } from '@irdashies/i18n';

// Track wetness constants
const MIN_WETNESS = 1;
const MAX_WETNESS = 7; // Extremely Wet
const DEFAULT_WETNESS = 0;
const WETNESS_LEVELS: Record<number, string> = {
  0: 'notAvailable',
  1: 'common:trackWetness.dry',
  2: 'common:trackWetness.mostlyDry',
  3: 'common:trackWetness.veryLightlyWet',
  4: 'common:trackWetness.lightlyWet',
  5: 'common:trackWetness.moderatelyWet',
  6: 'common:trackWetness.veryWet',
  7: 'common:trackWetness.extremelyWet',
};

export interface WeatherTrackWetnessProps {
  trackMoisture?: number;
  variant?: 'default' | 'compact' | 'inline';
}

export const WeatherTrackWetness = memo(
  ({ trackMoisture, variant = 'default' }: WeatherTrackWetnessProps) => {
    const t = useT('widgets/weather');
    // Calculate wetness percentage (0-100%)
    const normalizedMoisture = trackMoisture || MIN_WETNESS;
    const wetnessScale = MAX_WETNESS - MIN_WETNESS;
    const trackWetnessPct =
      ((normalizedMoisture - MIN_WETNESS) / wetnessScale) * 100;

    // Get the descriptive state of track wetness
    const safeTrackMoisture = trackMoisture ?? DEFAULT_WETNESS;
    const trackStateLabel = t(
      WETNESS_LEVELS[safeTrackMoisture] ?? 'wetness.unknown'
    );

    if (variant === 'compact') {
      return (
        <div className="bg-slate-800/70 px-2 py-1 rounded-sm min-w-0">
          <div className="flex items-center gap-x-1.5">
            <WavesIcon size={12} className="flex-none text-white/50" />
            <span className="text-sm font-medium capitalize truncate">
              {trackStateLabel}
            </span>
          </div>
        </div>
      );
    }

    if (variant === 'inline') {
      return (
        <div className="bg-slate-800/70 px-2 py-1 rounded-sm min-w-0">
          <div className="flex items-center gap-x-1.5 text-sm">
            <WavesIcon size={12} className="flex-none text-white/50" />
            <span className="truncate min-w-0 text-white/60">
              {t('wetness.title')}
            </span>
            <div className="flex-none whitespace-nowrap text-right font-medium capitalize">
              {trackStateLabel}
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="bg-slate-800/70 p-2 rounded-sm w-full min-w-0">
        <div className="flex flex-row gap-x-2 items-center text-sm mb-2">
          <WavesIcon className="flex-none" />
          <div className="flex-1 min-w-0 truncate capitalize">
            {trackStateLabel}
          </div>
        </div>

        <div className="flex items-center flex-row gap-x-2 px-1">
          <SunIcon size={14} className="text-gray-400 flex-none" />
          <div className="grow bg-gray-700/50 rounded-full h-2">
            <div
              role="progressbar"
              aria-valuenow={trackWetnessPct}
              aria-valuemin={0}
              aria-valuemax={100}
              style={{ width: `${trackWetnessPct}%` }}
              className="bg-blue-500 h-2 rounded-full transition-all duration-1000 ease-in-out shadow-[0_0_8px_rgba(59,130,246,0.5)]"
            ></div>
          </div>
          <DropIcon size={14} className="text-blue-400 flex-none" />
        </div>
      </div>
    );
  }
);
WeatherTrackWetness.displayName = 'WeatherTrackWetness';
