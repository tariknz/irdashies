import { memo, useMemo } from 'react';
import { useT } from '@irdashies/i18n';
import { resolveSpeedUnit, speedFromMs } from '@irdashies/utils/units';

export interface InputGearProps {
  gear?: number;
  speedMs?: number;
  unit?: number;
  /** Overrides the gear number colour (shift flash). */
  flashColor?: string;
  settings: {
    size: number;
    unit: 'mph' | 'km/h' | 'auto' | 'none';
    showspeed: boolean;
    showspeedunit: boolean;
    /** Swap the speed number and the km/h unit (order + emphasis). */
    swapSpeedUnit?: boolean;
  };
}

export const InputGear = memo(
  ({ gear, speedMs, unit, flashColor, settings }: InputGearProps) => {
    const t = useT('widgets/input');
    const texts = useMemo(
      () => ({
        reverse: t('common:gear.reverse.short'),
        neutral: t('common:gear.neutral.short'),
        'km/h': t('common:unit.kilometresPerHour'),
        mph: t('common:unit.milesPerHour'),
      }),
      [t]
    );
    // 'none' is vestigial — the settings UI only offers auto/mph/km/h — but the
    // type still permits it, and it previously fell through to mph. Kept that
    // way rather than quietly changing behaviour for a hand-edited config.
    const displayUnit = resolveSpeedUnit(
      settings.unit === 'none' ? 'mph' : settings.unit,
      unit
    );
    const speed = speedFromMs(speedMs ?? 0, displayUnit);
    let gearText;
    switch (gear) {
      case -1:
        gearText = texts.reverse;
        break;
      case 0:
      case null:
      case undefined:
        gearText = texts.neutral;
        break;
      default:
        gearText = `${gear}`;
        break;
    }

    const displaySize = settings.size / 100;
    const displayMultiplier =
      settings.showspeed && settings.showspeedunit
        ? 50
        : settings.showspeed
          ? 55
          : 90;

    return (
      <div className="@container-size flex items-center justify-center p-1 font-mono w-full h-full">
        <div className="flex flex-col items-center">
          <div
            className="font-bold leading-none"
            style={{
              fontSize: `min(${displaySize * displayMultiplier}cqh, ${displaySize * 100}cqw)`,
              color: flashColor,
            }}
          >
            {gearText}
          </div>
          {settings.swapSpeedUnit ? (
            <>
              {settings.showspeed && settings.showspeedunit && (
                <div
                  className="text-gray-400 leading-none"
                  style={{
                    fontSize: `min(${displaySize * (displayMultiplier / 4)}cqh, ${displaySize * 25}cqw)`,
                  }}
                >
                  {texts[displayUnit]}
                </div>
              )}
              {settings.showspeed && (
                <div
                  className="text-gray-200 leading-none"
                  style={{
                    fontSize: `min(${displaySize * (displayMultiplier / 2)}cqh, ${displaySize * 45}cqw)`,
                  }}
                >
                  {speed.toFixed(0)}
                </div>
              )}
            </>
          ) : (
            <>
              {settings.showspeed && (
                <div
                  className="text-gray-200 leading-none"
                  style={{
                    fontSize: `min(${displaySize * (displayMultiplier / 2)}cqh, ${displaySize * 45}cqw)`,
                  }}
                >
                  {speed.toFixed(0)}
                </div>
              )}
              {settings.showspeed && settings.showspeedunit && (
                <div
                  className="text-gray-400 leading-none"
                  style={{
                    fontSize: `min(${displaySize * (displayMultiplier / 4)}cqh, ${displaySize * 25}cqw)`,
                  }}
                >
                  {texts[displayUnit]}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    );
  },
  gearPropsEqual
);

/** Skip re-renders while the displayed gear text and speed digits are unchanged. */
function gearPropsEqual(
  previous: InputGearProps,
  next: InputGearProps
): boolean {
  if (
    previous.settings !== next.settings ||
    previous.gear !== next.gear ||
    previous.flashColor !== next.flashColor ||
    previous.unit !== next.unit
  )
    return false;
  if (!next.settings.showspeed) return true;
  const unit = resolveSpeedUnit(
    next.settings.unit === 'none' ? 'mph' : next.settings.unit,
    next.unit
  );
  return (
    speedFromMs(previous.speedMs ?? 0, unit).toFixed(0) ===
    speedFromMs(next.speedMs ?? 0, unit).toFixed(0)
  );
}

InputGear.displayName = 'InputGear';
