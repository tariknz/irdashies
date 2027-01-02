import { useEffect, useMemo, useState } from 'react';
import type { CarData } from '@irdashies/utils/carData';
import type { ShiftPointSettings } from '@irdashies/types';
import { useT } from '@irdashies/i18n';
import { useCustomShiftPoints } from '../hooks/useCustomShiftPoints';

/** Pedal travel that counts as accelerating, and as braking. */
const UPSHIFT_MIN_THROTTLE = 0.05;
const UPSHIFT_MAX_BRAKE = 0.05;

export interface ShiftLightProps {
  rpm: number;
  maxRpm: number;
  /** iRacing shift threshold; falls back to 90% of redline. */
  shiftRpm?: number;
  /** Current gear */
  gear?: number;
  /** Forward gears; no cue in the last one. 0 when unknown. */
  gearCount?: number;
  /** Throttle pedal, 0..1. */
  throttle?: number;
  /** Brake pedal, 0..1. */
  brake?: number;
  /** Whether to show RPM text display (default: true) */
  showRpmText?: boolean;
  /** Canonical car data for custom shift point lookup */
  carData?: CarData | null;
  /** CarPath from iRacing session (for custom shift points) */
  carPath?: string;
  /** CarModel, where the sim sets one: the custom shift points key as-is. */
  carModel?: string;
  /** Custom shift point settings */
  shiftPointSettings?: ShiftPointSettings;
  /** Background opacity */
  opacity?: number;
}

export const ShiftLight = ({
  rpm,
  maxRpm,
  shiftRpm = 0,
  gear = 0,
  gearCount = 0,
  throttle = 1,
  brake = 0,
  showRpmText = true,
  carData = null,
  carPath = undefined,
  carModel = undefined,
  shiftPointSettings = undefined,
  opacity = 100,
}: ShiftLightProps) => {
  const t = useT('widgets/shiftlight');
  // Drawn on each rpm change, so looked up once per language.
  const texts = useMemo(
    () => ({ rpm: t('display.rpm.short'), shift: t('display.shift.short') }),
    [t]
  );
  const [customShiftFlash, setCustomShiftFlash] = useState(false);

  const clampedRpm = Math.max(0, Math.min(rpm || 0, maxRpm));

  const {
    shouldShowShiftIndicator: shouldShowCustomShift,
    indicatorType,
    indicatorColor,
    carConfig,
  } = useCustomShiftPoints(
    shiftPointSettings,
    carPath,
    gear,
    clampedRpm,
    carData,
    carModel
  );

  // A cue only means "upshift now" when there is a gear to go up to and the
  // driver is accelerating. Otherwise it fires uselessly at the limiter in top
  // gear, and on a downshift, where the revs jump past the shift point as the
  // lower gear engages -- the brake test covers a heel-and-toe blip, which is
  // throttle under braking.
  const canUpshift =
    (gearCount <= 0 || gear < gearCount) &&
    throttle >= UPSHIFT_MIN_THROTTLE &&
    brake <= UPSHIFT_MAX_BRAKE;

  const automaticShiftRpm = shiftRpm > 0 ? shiftRpm : maxRpm * 0.9;
  const shouldShowShift =
    canUpshift &&
    (shiftPointSettings?.enabled
      ? shouldShowCustomShift
      : gear > 0 && automaticShiftRpm > 0 && rpm >= automaticShiftRpm);

  const getRpmBoxStyle = () => {
    if (!shouldShowShift) return {};

    const baseStyle = {
      transition: 'all 0.2s ease',
    };

    switch (indicatorType) {
      case 'glow':
        return {
          ...baseStyle,
          boxShadow: `0 0 20px ${indicatorColor}, 0 0 40px ${indicatorColor}`,
          backgroundColor: indicatorColor,
          color: '#000000',
          border: `2px solid ${indicatorColor}`,
        };
      case 'border':
        return {
          ...baseStyle,
          boxShadow: `0 0 15px ${indicatorColor}`,
          border: `3px solid ${indicatorColor}`,
          backgroundColor: 'rgba(0,0,0,0.8)',
        };
      case 'pulse':
        return {
          ...baseStyle,
          boxShadow: `0 0 15px ${indicatorColor}`,
          backgroundColor: customShiftFlash
            ? indicatorColor
            : 'rgba(0,0,0,0.8)',
          color: customShiftFlash ? '#000000' : '#ffffff',

          border: `2px solid ${indicatorColor}`,
        };
      default:
        return baseStyle;
    }
  };

  // Determine if RPM box should be shown - always show when custom shift points are configured
  const shouldShowRpmBox =
    showRpmText ||
    shouldShowShift ||
    !!(shiftPointSettings?.enabled && carConfig?.enabled);

  // Custom shift point flash effect
  useEffect(() => {
    if (shouldShowShift && indicatorType === 'pulse') {
      const interval = setInterval(() => {
        setCustomShiftFlash((prevFlash) => !prevFlash);
      }, 100);
      return () => {
        clearInterval(interval);
        setCustomShiftFlash(false);
      };
    }
  }, [shouldShowShift, indicatorType]);

  return (
    <div
      className={`@container-[size] flex  justify-center items-center w-full h-full gap-2`}
    >
      {shouldShowRpmBox && (
        <div
          data-testid="shiftlight-box"
          className={`bg-slate-800/(--bg-opacity) flex relative items-center justify-center rounded-lg`}
          style={{
            ['--bg-opacity' as string]: `${opacity ?? 80}%`,
            padding: `1px`,
          }}
        >
          <div
            id="rpm-text"
            className={`bg-slate-800/(--bg-opacity) text-2xl flex relative font-mono font-bold text-white px-4 mx-2 rounded-lg transition-colors duration-200 whitespace-nowrap justify-center items-center`}
            style={{
              ...getRpmBoxStyle(),
              height: '3em',
              ['--bg-opacity' as string]: `${opacity ?? 80}%`,
              padding: `1px`,
            }}
          >
            {showRpmText && (
              <>
                {shouldShowShift ? (
                  <span className="font-bold text-[2em]">{texts.shift}</span>
                ) : (
                  <>
                    {Math.round(clampedRpm).toLocaleString('en-US')}
                    <span className="text-[0.6em] ml-2">{texts.rpm}</span>
                  </>
                )}
              </>
            )}
            {!showRpmText && shouldShowShift && (
              <span className="font-bold text-[2em]">{texts.shift}</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
