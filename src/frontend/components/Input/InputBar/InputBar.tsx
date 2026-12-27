import { memo, useMemo } from 'react';
import { useT } from '@irdashies/i18n';
import { getColor } from '@irdashies/utils/colors';

const INPUT_CONFIG = [
  { key: 'clutch', color: getColor('blue') },
  { key: 'brake', color: getColor('red') },
  { key: 'throttle', color: getColor('green') },
] as const;

export interface InputBarProps {
  brake?: number;
  throttle?: number;
  clutch?: number;
  brakeAbsActive?: boolean;
  settings: {
    includeClutch: boolean;
    includeBrake: boolean;
    includeThrottle: boolean;
    includeAbs: boolean;
    /** Percent of the original width, 50-300. */
    width?: number;
  };
}

/**
 * A narrower bar keeps its slot, so the value labels above never
 * crowd; it shrinks toward its own centre. A wider bar widens the slot.
 */
export const barSizing = (width: number | undefined) => {
  const percent =
    typeof width === 'number' && Number.isFinite(width)
      ? Math.min(300, Math.max(50, width))
      : 100;
  const slot = Math.max(100, percent);
  return {
    aspectRatio: `${slot / 100} / 4`,
    fillWidth: `${(percent / slot) * 100}%`,
  };
};

export const InputBar = memo(
  ({ brake, throttle, clutch, brakeAbsActive, settings }: InputBarProps) => {
    const t = useT('widgets/input');
    const absText = useMemo(() => t('bar.abs.short'), [t]);
    const { includeAbs, includeClutch, includeBrake, includeThrottle } =
      settings;
    const sizing = barSizing(settings.width);

    const activeInputs = useMemo(() => {
      return INPUT_CONFIG.filter(({ key }) => {
        if (key === 'clutch') return includeClutch;
        if (key === 'throttle') return includeThrottle;
        if (key === 'brake') return includeBrake;
        return false;
      }).map(({ key, color }) => {
        const value =
          key === 'clutch'
            ? (clutch ?? 0)
            : key === 'brake'
              ? (brake ?? 0)
              : (throttle ?? 0);
        const isBrakeWithAbs = key === 'brake' && brakeAbsActive && includeAbs;
        return {
          key,
          value,
          color: isBrakeWithAbs ? getColor('yellow', 500) : color,
          showAbs: isBrakeWithAbs,
        };
      });
    }, [
      brake,
      throttle,
      clutch,
      brakeAbsActive,
      includeClutch,
      includeBrake,
      includeThrottle,
      includeAbs,
    ]);

    return (
      <div className="flex gap-1 w-full h-full relative justify-center">
        {activeInputs.map(({ key, value, color, showAbs }) => (
          <div
            key={key}
            data-testid={`input-bar-${key}`}
            className="flex flex-col relative min-w-0 h-full"
            style={{ aspectRatio: sizing.aspectRatio, width: 'auto' }}
          >
            <div
              className={`text-xs text-center flex justify-center ${value === 0 ? 'text-gray-400' : 'text-white'}`}
            >
              {(value * 100).toFixed(0)}
            </div>
            <div className="flex-1 flex flex-col justify-end items-center relative min-h-0">
              <div
                data-testid={`input-bar-fill-${key}`}
                className="h-full origin-bottom transition-transform duration-50 ease-out"
                style={{
                  width: sizing.fillWidth,
                  transform: `scaleY(${Math.max(0, Math.min(1, value))})`,
                  backgroundColor: color,
                }}
              />
              {showAbs && (
                <div className="absolute bottom-1 left-1/2 -translate-x-1/2 text-[11px] font-bold text-white text-shadow-md pointer-events-none">
                  {absText}
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
    );
  }
);

InputBar.displayName = 'InputBar';
