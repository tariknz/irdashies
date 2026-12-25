import { memo, useCallback, useMemo, type ReactNode } from 'react';
import type { InputWidgetSettings, LayoutNode } from '@irdashies/types';
import { InputAbsIndicator } from '../InputAbsIndicator/InputAbsIndicator';
import { InputBar } from '../InputBar/InputBar';
import { InputCornerSpeeds } from '../InputCornerSpeeds/InputCornerSpeeds';
import { InputGear } from '../InputGear/InputGear';
import { InputSteer } from '../InputSteer/InputSteer';
import { useWheelImage } from '../InputSteer/useWheelImage';
import { InputTrace } from '../InputTrace/InputTrace';
import { getInputLayoutTree } from '../layout';

export interface InputProps {
  brake?: number;
  throttle?: number;
  clutch?: number;
  gear?: number;
  speed?: number;
  unit?: number;
  steer?: number;
  brakeAbsActive?: boolean;
  traceTick?: number;
  settings: InputWidgetSettings['config'];
  /** Background colour while the shift flash is on. */
  flashColor?: string;
  /** Gear number colour while a shift flash is on. */
  gearFlashColor?: string;
}

interface LayoutNodeViewProps {
  node: LayoutNode;
  renderElement: (id: string) => ReactNode;
}

// Declared at module level so its identity is stable. A component declared
// inside render would remount every element (and wipe the trace) each frame.
const LayoutNodeView = ({ node, renderElement }: LayoutNodeViewProps) => {
  const style = { flex: `${node.weight || 1} 1 0%` };
  const direction = node.direction === 'row' ? 'flex-row' : 'flex-col';

  if (node.type === 'box') {
    return (
      <div className={`flex ${direction} gap-1 min-w-0 min-h-0`} style={style}>
        {[...new Set(node.widgets)].map((id) => (
          <div key={id} className="flex flex-1 min-w-0 min-h-0">
            {renderElement(id)}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className={`flex ${direction} gap-1 min-w-0 min-h-0`} style={style}>
      {node.children.map((child) => (
        <LayoutNodeView
          key={child.id}
          node={child}
          renderElement={renderElement}
        />
      ))}
    </div>
  );
};

/** Render the configured layout tree, feeding each element its selected inputs. */
export const InputContainer = memo(
  ({
    brake,
    throttle,
    clutch,
    gear,
    speed,
    steer,
    unit,
    brakeAbsActive,
    traceTick,
    settings,
    flashColor,
    gearFlashColor,
  }: InputProps) => {
    const tree = useMemo(() => getInputLayoutTree(settings), [settings]);
    const customImage = useWheelImage(
      settings.steer.config?.style === 'custom'
        ? settings.steer.config.customImageFilename
        : undefined
    );

    const traceInput = useMemo(
      () => ({ brake, throttle, clutch, brakeAbsActive, steer, traceTick }),
      [brake, throttle, clutch, brakeAbsActive, steer, traceTick]
    );
    const renderElement = useCallback(
      (id: string) => {
        switch (id) {
          case 'trace':
            return <InputTrace input={traceInput} settings={settings.trace} />;
          case 'bar':
            return (
              <InputBar
                brake={brake}
                brakeAbsActive={brakeAbsActive}
                throttle={throttle}
                clutch={clutch}
                settings={settings.bar}
              />
            );
          case 'gear':
            return (
              <InputGear
                gear={gear}
                speedMs={speed}
                unit={unit}
                settings={settings.gear}
                flashColor={gearFlashColor}
              />
            );
          case 'cornerSpeeds':
            return (
              <InputCornerSpeeds
                unit={settings.gear.unit}
                colorComparison={settings.cornerSpeeds?.colorComparison}
              />
            );
          case 'abs':
            return (
              <div className="flex flex-1 min-w-0 items-center justify-center p-2">
                <InputAbsIndicator
                  absActive={brakeAbsActive ?? false}
                  className="w-full h-full aspect-[512/357.25]"
                />
              </div>
            );
          case 'steer':
            return (
              <InputSteer
                angleRad={steer}
                wheelStyle={settings.steer.config?.style}
                wheelColor={settings.steer.config?.color}
                customImage={customImage}
                gear={gear}
                speedMs={speed}
                unit={unit}
                gearSettings={settings.gear}
                flashColor={gearFlashColor}
              />
            );
          default:
            return null;
        }
      },
      [
        traceInput,
        brake,
        throttle,
        clutch,
        gear,
        speed,
        steer,
        unit,
        brakeAbsActive,
        settings,
        customImage,
        gearFlashColor,
      ]
    );

    return (
      <div
        className="w-full h-full flex p-2 rounded-md bg-slate-800/(--bg-opacity)"
        style={{
          ['--bg-opacity' as string]: `${settings.background?.opacity ?? 80}%`,
          backgroundColor: flashColor,
        }}
      >
        <LayoutNodeView node={tree} renderElement={renderElement} />
      </div>
    );
  }
);
InputContainer.displayName = 'InputContainer';
