import { memo, useMemo } from 'react';
import { useT } from '@irdashies/i18n';
import { useDriverControlsSnapshot } from '@irdashies/context';

export interface PitExitInputsProps {
  showThrottle: boolean | undefined;
  showClutch: boolean | undefined;
}

interface InputBarColumnProps {
  value: number;
  color: string;
  label: string;
}

const InputBarColumn = ({ value, color, label }: InputBarColumnProps) => (
  <div className="flex flex-col flex-1 h-full items-center gap-1">
    <span className="text-xs text-white font-medium tabular-nums leading-none">
      {Math.round(value * 100)}
    </span>
    <div className="relative w-full min-w-5 bg-slate-700/50 rounded overflow-hidden min-h-10 h-full">
      <div
        className="absolute bottom-0 w-full transition-[height] duration-50 ease-out"
        style={{ height: `${value * 100}%`, backgroundColor: color }}
      />
    </div>
    <span className="text-xs text-slate-400 leading-none">{label}</span>
  </div>
);

/**
 * Pit exit input bars matching the unified bar style of the pitlane helper.
 */
export const PitExitInputs = memo(
  ({ showThrottle, showClutch }: PitExitInputsProps) => {
    const t = useT('widgets/pitlanehelper');
    const clutchLabel = useMemo(() => t('input.clutch.short'), [t]);
    const throttleLabel = useMemo(() => t('input.throttle.short'), [t]);
    const controls = useDriverControlsSnapshot();
    const throttle = controls?.throttle ?? 0;
    const clutchRaw = controls?.clutch ?? 1;

    // 0=disengaged (pedal pressed) to 1=fully engaged (pedal not pressed) so invert
    const clutch = 1 - clutchRaw;

    if (!showThrottle && !showClutch) {
      return null;
    }

    return (
      <>
        {showClutch && (
          <InputBarColumn
            value={clutch}
            color="rgb(59, 130, 246)"
            label={clutchLabel}
          />
        )}
        {showThrottle && (
          <InputBarColumn
            value={throttle}
            color="rgb(34, 197, 94)"
            label={throttleLabel}
          />
        )}
      </>
    );
  }
);

PitExitInputs.displayName = 'PitExitInputs';
