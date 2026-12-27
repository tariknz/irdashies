import { memo } from 'react';
import { PathIcon } from '@phosphor-icons/react';
import { useT } from '@irdashies/i18n';
import { simValueKey } from '../../../../locales/valueKey';

interface Props {
  trackRubbered: string | undefined;
  variant?: 'default' | 'compact' | 'inline';
}

export const WeatherTrackRubbered = memo(
  ({ trackRubbered, variant = 'default' }: Props) => {
    const t = useT('widgets/weather');
    const label = trackRubbered
      ? t(`common:trackRubber.${simValueKey(trackRubbered)}`, {
          defaultValue: trackRubbered,
        })
      : t('notAvailable');

    if (variant === 'compact') {
      return (
        <div className="bg-slate-800/70 px-2 py-1 rounded-sm min-w-0">
          <div className="flex items-center gap-x-1.5">
            <PathIcon size={12} className="flex-none text-white/50" />
            <div
              className="text-sm font-medium capitalize truncate"
              title={label}
            >
              {label}
            </div>
          </div>
        </div>
      );
    }

    if (variant === 'inline') {
      return (
        <div className="bg-slate-800/70 px-2 py-1 rounded-sm min-w-0">
          <div className="flex items-center gap-x-1.5 text-sm">
            <PathIcon size={12} className="flex-none text-white/50" />
            <span className="truncate min-w-0 text-white/60">
              {t('rubber.title')}
            </span>
            <div
              className="flex-none whitespace-nowrap text-right font-medium capitalize"
              title={label}
            >
              {label}
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="bg-slate-800/70 p-2 rounded-sm w-full min-w-0">
        <div className="flex flex-row gap-x-2 items-center text-sm">
          <PathIcon className="flex-none" />
          <span className="flex-none @max-[160px]:hidden">
            {t('rubber.title')}
          </span>
          <div
            className="flex-1 min-w-0 truncate text-right capitalize"
            title={label}
          >
            {label}
          </div>
        </div>
      </div>
    );
  }
);
WeatherTrackRubbered.displayName = 'WeatherTrackRubbered';
