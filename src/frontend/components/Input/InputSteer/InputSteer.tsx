import { useMemo } from 'react';
import {
  DefaultB,
  DefaultW,
  FormulaB,
  FormulaW,
  LmpB,
  LmpW,
  NascarB,
  NascarW,
  UshapeB,
  UshapeW,
} from './wheels';
import { RotationIndicator } from './RotationIndicator';
import { SteerDial } from './SteerDial';
import type { SteerDialProps } from './SteerDial';

export type WheelStyle =
  'formula' | 'lmp' | 'nascar' | 'ushape' | 'default' | 'ring' | 'custom';

const wheelComponentMap = {
  default: {
    dark: DefaultB,
    light: DefaultW,
  },
  formula: {
    dark: FormulaB,
    light: FormulaW,
  },
  lmp: {
    dark: LmpB,
    light: LmpW,
  },
  nascar: {
    dark: NascarB,
    light: NascarW,
  },
  ushape: {
    dark: UshapeB,
    light: UshapeW,
  },
};

export interface InputSteerProps {
  angleRad?: number;
  wheelStyle?: WheelStyle;
  wheelColor?: 'dark' | 'light';
  /** Data URL of the user's own wheel image, used by the `custom` style. */
  customImage?: string;
  /** Percent of telemetry angle used for on-screen rotation (100 = 1:1). */
  rotationScale?: number;
  /** Used by the `ring` style to render gear + speed inside the dial. */
  gear?: number;
  speedMs?: number;
  unit?: number;
  gearSettings?: SteerDialProps['gearSettings'];
  flashColor?: SteerDialProps['flashColor'];
}

export function InputSteer({
  angleRad = 0,
  wheelStyle = 'default',
  wheelColor = 'light',
  customImage,
  rotationScale = 100,
  gear,
  speedMs,
  unit,
  gearSettings,
  flashColor,
}: InputSteerProps) {
  const scale =
    typeof rotationScale === 'number' && Number.isFinite(rotationScale)
      ? Math.min(200, Math.max(25, rotationScale))
      : 100;
  const scaledAngleRad = angleRad * (scale / 100);

  // Memoize the wheel component selection (only changes when style/color change)
  const WheelComponent = useMemo(() => {
    const entry =
      wheelComponentMap[wheelStyle as keyof typeof wheelComponentMap];
    return (entry ?? wheelComponentMap.default)[wheelColor];
  }, [wheelStyle, wheelColor]);

  if (wheelStyle === 'ring') {
    return (
      <SteerDial
        angleRad={scaledAngleRad}
        gear={gear}
        speedMs={speedMs}
        unit={unit}
        wheelColor={wheelColor}
        gearSettings={gearSettings}
        flashColor={flashColor}
      />
    );
  }

  return (
    <div className="w-full h-full flex fill-white relative">
      <div
        className="w-full h-full flex justify-center"
        style={{
          transform: `rotate(${-scaledAngleRad}rad)`,
          transformBox: 'fill-box',
          transformOrigin: 'center',
          willChange: 'transform',
        }}
      >
        {wheelStyle === 'custom' && customImage ? (
          <img
            src={customImage}
            alt=""
            draggable={false}
            className="w-full h-full object-contain select-none"
          />
        ) : (
          <WheelComponent />
        )}
      </div>
      <RotationIndicator currentAngleRad={scaledAngleRad} />
    </div>
  );
}
