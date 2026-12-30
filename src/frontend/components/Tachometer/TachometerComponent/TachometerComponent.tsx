import { useEffect, useMemo, useState } from 'react';
import type { CarData } from '../../../utils/carData';
import type { ShiftPointSettings } from '@irdashies/types';
import { EngineWarnings } from '@irdashies/types';
import { useT } from '@irdashies/i18n';

export interface TachometerProps {
  rpm: number;
  maxRpm: number;
  engineWarnings?: number;
  /** Current gear */
  gear?: number;
  /** RPM when LEDs should blink purple (shift point) */
  shiftRpm?: number;
  /** Number of LED lights to display (default: 10) */
  numLights?: number;
  /** Whether to show RPM text display (default: true) */
  showRpmText?: boolean;
  rpmOrientation?: 'horizontal' | 'bottom' | 'top';
  /** Car-specific RPM thresholds for each LED */
  gearRpmThresholds?: number[] | null;
  /** Car-specific LED colors */
  ledColors?: string[] | null;
  /** Car data for LED count */
  carData?: CarData | null;
  /** CarPath from iRacing session (for custom shift points) */
  carPath?: string;
  /** Custom shift point settings */
  shiftPointSettings?: ShiftPointSettings;
  /** Background opacity */
  opacity?: number;
  oilTemp?: number;
  waterTemp?: number;
  showOilTemp?: boolean;
  showWaterTemp?: boolean;
  oilTempPosition?: 'top' | 'bottom';
  waterTempPosition?: 'top' | 'bottom';
  /** Swap which side oil/water sit on (default: oil left, water right). */
  swapTempSides?: boolean;
  /** 0-100: slide the oil box from the edge toward the centre. */
  oilEdgeOffset?: number;
  /** 0-100: slide the water box from the edge toward the centre. */
  waterEdgeOffset?: number;
}

export const Tachometer = ({
  rpm,
  maxRpm,
  gear = 0,
  engineWarnings = 0,
  shiftRpm = 0, // Optional shift RPM (DriverCarSLShiftRPM)
  numLights = 10,
  showRpmText = true,
  rpmOrientation = 'bottom',
  gearRpmThresholds = null,
  ledColors = null,
  carData = null,
  carPath = undefined,
  shiftPointSettings = undefined,
  opacity = 100,
  oilTemp = 0,
  waterTemp = 0,
  showOilTemp = true,
  showWaterTemp = true,
  oilTempPosition = 'top',
  waterTempPosition = 'top',
  swapTempSides = false,
  oilEdgeOffset = 0,
  waterEdgeOffset = 0,
}: TachometerProps) => {
  const t = useT('widgets/tachometer');
  // Drawn on each rpm change, so looked up once per language.
  const texts = useMemo(
    () => ({
      oil: t('display.oil.short'),
      water: t('display.water.short'),
      rpm: t('display.rpm.short'),
      shift: t('display.shift.short'),
    }),
    [t]
  );
  const [flash, setFlash] = useState(false);
  const [customShiftFlash, setCustomShiftFlash] = useState(false);

  const clampedRpm = Math.max(0, Math.min(rpm || 0, maxRpm));

  const bundledRedlineRpm = gearRpmThresholds?.[0];
  // LMU guesses a shift point at 95% of the rev limit when a car has no known
  // shift point. With no reported rev limit that guess sits above the car's
  // bundled redline and can never be reached, so use the bundled threshold
  // there. A real shift point still wins even above the bundled redline.
  // Calculate effective thresholds with fallbacks. The real shift point wins
  // over a palette's redline so the purple shift signal lands at shift time,
  // not the rev limit.
  const effectiveShiftRpm =
    shiftRpm &&
    bundledRedlineRpm !== undefined &&
    shiftRpm > bundledRedlineRpm &&
    shiftRpm === Math.round(maxRpm * 0.95)
      ? bundledRedlineRpm
      : shiftRpm || (bundledRedlineRpm ?? maxRpm * 0.9);
  // Blink from the shift point for every car; cars without their own blink
  // cadence (283 of 343 LMU cars) get the 200ms default.
  const blinkInterval = carData?.redlineBlinkInterval || 200;
  const shouldBlink = clampedRpm >= effectiveShiftRpm;
  const pitLimiter = !!(engineWarnings & EngineWarnings.PitSpeedLimiter);

  // Use car-specific LED count if available
  const effectiveNumLights =
    carData?.ledNumber || (ledColors ? ledColors.length - 1 : numLights);

  const ledLabels = useMemo(
    () =>
      Array.from({ length: effectiveNumLights }, (_, i) =>
        t('display.led.ariaLabel', { number: i + 1 })
      ),
    [t, effectiveNumLights]
  );

  // Settings are keyed by the canonical bundled car ID.
  const carId = carData?.carId ?? carPath;
  const carConfig = carId && shiftPointSettings?.carConfigs[carId];
  const customShiftPoint =
    carConfig && typeof carConfig !== 'string' && carConfig.enabled
      ? carConfig.gearShiftPoints[gear.toString()]?.shiftRpm
      : undefined;
  const shouldShowCustomShift = !!(
    shiftPointSettings?.enabled &&
    customShiftPoint &&
    clampedRpm >= customShiftPoint &&
    gear > 0
  );
  const indicatorType = shiftPointSettings?.indicatorType || 'glow';
  const indicatorColor = shiftPointSettings?.indicatorColor || '#00ff00';

  // Calculate activation thresholds for each light with distinct values
  const getActivationThreshold = (ledIndex: number) => {
    if (gearRpmThresholds && gearRpmThresholds[ledIndex + 1]) {
      return gearRpmThresholds[ledIndex + 1]; // Skip first element (redline), LEDs start at index 1
    }

    // Fallback to original logic
    const lastLedIndex = effectiveNumLights - 1;
    const secondLastIndex = effectiveNumLights - 2;
    const thirdLastIndex = effectiveNumLights - 3;

    // Special thresholds for last three LEDs
    if (ledIndex === lastLedIndex) {
      return effectiveShiftRpm * 0.9; // Last LED (red) at 90%
    } else if (ledIndex === secondLastIndex) {
      return effectiveShiftRpm * 0.85; // Second last LED (yellow) at 85%
    } else if (ledIndex === thirdLastIndex) {
      return effectiveShiftRpm * 0.8; // Third last LED (yellow) at 80%
    }

    // For the rest, distribute evenly between 0% and 75%
    const normalizedIndex = ledIndex / (effectiveNumLights - 3);
    return effectiveShiftRpm * 0.75 * normalizedIndex;
  };

  // Calculate how many LEDs should be active based on RPM
  const getActiveLights = () => {
    // Always show no lights when RPM is 0
    if (clampedRpm <= 0) return 0;

    // Always show all lights when at or above shift point
    if (clampedRpm >= effectiveShiftRpm) return effectiveNumLights;

    if (gearRpmThresholds && gearRpmThresholds.length > 1) {
      // Count how many thresholds are met (skip first element which is redline)
      let activeCount = 0;
      for (
        let i = 1;
        i < gearRpmThresholds.length && i <= effectiveNumLights;
        i++
      ) {
        if (clampedRpm >= gearRpmThresholds[i]) {
          activeCount++;
        }
      }
      return activeCount;
    }

    // Fallback: Count how many LEDs should be active based on current RPM
    let activeCount = 0;
    for (let i = 0; i < effectiveNumLights; i++) {
      if (clampedRpm >= getActivationThreshold(i)) {
        activeCount = i + 1;
      }
    }

    return activeCount;
  };

  // Determine if a specific LED should be active (handles center-out pattern)
  const isLedActive = (ledIndex: number): boolean => {
    if (!gearRpmThresholds || gearRpmThresholds.length <= 1) {
      // Fallback: simple left-to-right
      return ledIndex < activeLights;
    }

    // At or above the shift point the whole bar lights, so the purple shift
    // signal is the full bar for palette cars too.
    if (clampedRpm >= effectiveShiftRpm) return true;

    // Car-specific: check if this LED's threshold is met
    const thresholdIndex = ledIndex + 1; // Skip redline (index 0)
    if (thresholdIndex < gearRpmThresholds.length) {
      return clampedRpm >= gearRpmThresholds[thresholdIndex];
    }

    return false;
  };

  const activeLights = getActiveLights();

  const getRpmBoxStyle = () => {
    if (!shouldShowCustomShift) return {};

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
          border: `inset 2px solid ${indicatorColor}`,
        };
      case 'border':
        return {
          ...baseStyle,
          boxShadow: `0 0 15px ${indicatorColor}`,
          border: `inset 3px solid ${indicatorColor}`,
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
          border: `inset 2px solid ${indicatorColor}`,
        };
      default:
        return baseStyle;
    }
  };

  // Determine if RPM box should be shown - always show when custom shift points are configured
  const hasCustomShiftPoints = !!(
    shiftPointSettings?.enabled &&
    carConfig &&
    typeof carConfig !== 'string'
  );
  const shouldShowRpmBox = showRpmText || hasCustomShiftPoints;

  // Flash effect: the limiter pattern swaps at a slower cadence than the
  // shift blink; the limiter wins while engaged. Depend only on the chosen
  // cadence so crossing the shift point cannot restart the limiter timer.
  const flashIntervalMs = pitLimiter ? 400 : shouldBlink ? blinkInterval : 0;
  useEffect(() => {
    if (flashIntervalMs <= 0) return;

    const interval = setInterval(() => {
      setFlash((prevFlash) => !prevFlash);
    }, flashIntervalMs);

    return () => {
      clearInterval(interval);
      setFlash(false);
    };
  }, [flashIntervalMs]);

  // Custom shift point flash effect
  useEffect(() => {
    if (shouldShowCustomShift && indicatorType === 'pulse') {
      const interval = setInterval(() => {
        setCustomShiftFlash((prevFlash) => !prevFlash);
      }, 500);
      return () => {
        clearInterval(interval);
        setCustomShiftFlash(false);
      };
    }
  }, [shouldShowCustomShift, indicatorType]);

  // Determine the color for each LED
  const getLedColor = (index: number): string => {
    // Pit limiter: LEDs alternate red and blue down the bar and the pattern
    // swaps at a slower cadence than the shift signal.
    if (pitLimiter) {
      return (index + (flash ? 1 : 0)) % 2 === 0 ? '#ef4444' : '#3b82f6';
    }

    // Always gray for inactive LEDs
    if (!isLedActive(index)) {
      return '#1f2937'; // Dark gray for inactive LEDs
    }

    const argbColor = ledColors?.[index + 1];
    const carColor =
      argbColor && argbColor.length === 9 && argbColor.startsWith('#FF')
        ? '#' + argbColor.slice(3)
        : argbColor;

    // The shift signal blinks white↔purple from the shift point for every
    // car, palette included.
    if (shouldBlink) {
      return flash ? '#ffffff' : '#9333ea';
    }

    if (carColor) return carColor;

    // Phase 3: Below shift point - fixed color pattern based on position
    const lastLedIndex = effectiveNumLights - 1;
    const secondLastIndex = effectiveNumLights - 2;
    const thirdLastIndex = effectiveNumLights - 3;

    if (index === lastLedIndex) {
      return '#ef4444'; // Red for last LED
    } else if (index === secondLastIndex || index === thirdLastIndex) {
      return '#eab308'; // Yellow for second and third last LEDs
    } else {
      return '#22c55e'; // Green for all other LEDs
    }
  };

  // Match the RPM readout box exactly (text-2xl / 1.5em tall / px-4) so the
  // oil & water boxes are the same visual size.
  const tempBoxClass =
    'bg-slate-800/(--bg-opacity) text-2xl flex min-w-[5em] font-mono font-bold px-4 rounded-lg whitespace-nowrap justify-center items-center gap-1';
  const tempBoxStyle = {
    height: '1.5em',
    ['--bg-opacity' as string]: `${opacity ?? 80}%`,
  };

  // Map a 0-100 edge offset to a horizontal position (% of the LED bar),
  // capped well short of the centre so a box never covers a centred RPM box.
  const EDGE_PCT = 6;
  const CENTER_MAX_PCT = 38;
  const toOffsetPct = (offset: number) =>
    EDGE_PCT +
    (Math.max(0, Math.min(100, offset)) / 100) * (CENTER_MAX_PCT - EDGE_PCT);
  const oilOnLeft = !swapTempSides;

  const oilWarning = !!(engineWarnings & EngineWarnings.OilTempWarning);
  const waterWarning = !!(engineWarnings & EngineWarnings.WaterTempWarning);

  const renderTemp = (label: string, value: number, warning: boolean) => (
    <div
      className={`${tempBoxClass} ${warning ? 'text-red-500' : 'text-white'}`}
      style={tempBoxStyle}
    >
      <span className="text-[0.7em] text-gray-400">{label}</span>
      <span>{Math.round(value)}°C</span>
    </div>
  );

  const renderTempBox = (
    key: string,
    label: string,
    value: number,
    warning: boolean,
    position: 'top' | 'bottom',
    onLeft: boolean,
    offset: number
  ) => {
    const offsetPct = toOffsetPct(offset);
    return (
      <div
        key={key}
        className={`absolute ${position === 'top' ? 'bottom-full mb-2' : 'top-full mt-2'}`}
        style={
          onLeft
            ? { left: `${offsetPct}%`, transform: 'translateX(-50%)' }
            : { right: `${offsetPct}%`, transform: 'translateX(50%)' }
        }
      >
        {renderTemp(label, value, warning)}
      </div>
    );
  };
  return (
    <div
      className={`@container-[size] flex ${rpmOrientation === 'horizontal' ? 'flex-row' : rpmOrientation === 'top' ? 'flex-col-reverse' : 'flex-col'} justify-center items-center w-full h-full gap-2`}
    >
      {/* LEDs size to the 10-light baseline: fewer lights narrow the bar
          instead of growing the LEDs; only >10 lights shrink to fit. Temp
          boxes anchor to the full-width wrapper so a narrow bar cannot
          crowd them together. */}
      <div className="relative flex w-full justify-center">
        {/* OIL — defaults to the left of the bar, swappable */}
        {showOilTemp &&
          renderTempBox(
            'oil',
            texts.oil,
            oilTemp,
            oilWarning,
            oilTempPosition,
            oilOnLeft,
            oilEdgeOffset
          )}

        {/* WATER — opposite side of oil */}
        {showWaterTemp &&
          renderTempBox(
            'water',
            texts.water,
            waterTemp,
            waterWarning,
            waterTempPosition,
            !oilOnLeft,
            waterEdgeOffset
          )}

        <div
          id="ledcontainer"
          className={`bg-slate-800/(--bg-opacity) flex relative items-center justify-center rounded-full`}
          style={{
            ['--bg-opacity' as string]: `${opacity ?? 80}%`,
            padding: `4px min(40cqh, ${(42.5 / Math.max(effectiveNumLights, 10)).toFixed(2)}cqw)`,
          }}
        >
          {ledLabels.map((label, i) => (
            <div
              key={i}
              className="aspect-square p-0.5"
              style={{
                width: `min(80cqh, ${(85 / Math.max(effectiveNumLights, 10)).toFixed(2)}cqw)`,
              }}
            >
              <div
                className={`rounded-full w-full h-full border border-gray-600${
                  shouldBlink || pitLimiter
                    ? ''
                    : ' transition-all duration-300'
                }`}
                style={{
                  backgroundColor: getLedColor(i),
                  boxShadow:
                    pitLimiter || isLedActive(i)
                      ? `0 0 4px ${getLedColor(i)}`
                      : 'none',
                }}
                aria-label={label}
              />
            </div>
          ))}

          {shouldShowRpmBox && rpmOrientation === 'horizontal' && (
            <div
              id="rpm-text"
              className={`bg-slate-800/(--bg-opacity) text-2xl absolute right-[-8em] flex min-w-[6em] font-mono font-bold text-white px-4 mx-2 rounded-lg transition-colors duration-200 whitespace-nowrap justify-center items-center`}
              style={{
                ...getRpmBoxStyle(),
                height: '2em',
                ['--bg-opacity' as string]: `${opacity ?? 80}%`,
              }}
            >
              {showRpmText && (
                <>
                  {shouldShowCustomShift ? (
                    <span className="font-bold">{texts.shift}</span>
                  ) : (
                    <>
                      {Math.round(clampedRpm).toLocaleString('en-US')}
                      <span className="text-[0.6em] ml-2">{texts.rpm}</span>
                    </>
                  )}
                </>
              )}
              {!showRpmText && shouldShowCustomShift && (
                <span className="font-bold">{texts.shift}</span>
              )}
            </div>
          )}
        </div>
      </div>

      {shouldShowRpmBox && rpmOrientation !== 'horizontal' && (
        <div
          id="rpm-text"
          className={`bg-slate-800/(--bg-opacity) text-2xl flex min-w-[6em] font-mono font-bold text-white px-4 mx-2 rounded-lg transition-colors duration-200 whitespace-nowrap justify-center items-center`}
          style={{
            ...getRpmBoxStyle(),
            height: '1.5em',
            ['--bg-opacity' as string]: `${opacity ?? 80}%`,
          }}
        >
          {showRpmText && (
            <>
              {shouldShowCustomShift ? (
                <span className="font-bold">{texts.shift}</span>
              ) : (
                <>
                  {Math.round(clampedRpm).toLocaleString('en-US')}
                  <span className="text-[0.6em] ml-2">{texts.rpm}</span>
                </>
              )}
            </>
          )}
          {!showRpmText && shouldShowCustomShift && (
            <span className="font-bold">{texts.shift}</span>
          )}
        </div>
      )}
    </div>
  );
};
