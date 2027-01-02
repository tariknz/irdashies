import {
  createContext,
  useContext,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { normalizeWidgetScale, type WidgetCorners } from '@irdashies/types';

const WidgetScaleContext = createContext(1);

/** Absolute content scale; canvases use it to keep their backing buffers sharp. */
export const useWidgetScale = () => useContext(WidgetScaleContext);

interface WidgetScaleProps {
  scale?: number;
  /** This widget's own corner radii; theme.css applies them to its rounded parts. */
  corners?: WidgetCorners;
  children: ReactNode;
}

const cornerPx = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value)
    ? `${Math.min(64, Math.max(0, value))}px`
    : '0px';

const cornerStyle = (corners?: WidgetCorners): CSSProperties | undefined =>
  corners
    ? ({
        '--corner-tl': cornerPx(corners.tl),
        '--corner-tr': cornerPx(corners.tr),
        '--corner-br': cornerPx(corners.br),
        '--corner-bl': cornerPx(corners.bl),
      } as CSSProperties)
    : undefined;

/**
 * Keeps the host's frame in screen coordinates and lays out content in logical
 * pixels. Nested widgets (Gantry panels) use their own absolute scale, rather
 * than multiplying it by their host widget's scale.
 */
export const WidgetScale = ({ scale, corners, children }: WidgetScaleProps) => {
  const parentScale = useWidgetScale();
  const percent = normalizeWidgetScale(scale);
  const contentScale = percent / 100;
  const relativeScale = contentScale / parentScale;

  return (
    <div className="w-full h-full overflow-hidden" data-widget-scale={percent}>
      <div
        className="origin-top-left"
        data-widget-corners={corners ? '' : undefined}
        style={{
          ...cornerStyle(corners),
          width: `${100 / relativeScale}%`,
          height: `${100 / relativeScale}%`,
          transform:
            relativeScale === 1 ? undefined : `scale(${relativeScale})`,
        }}
      >
        <WidgetScaleContext.Provider value={contentScale}>
          {children}
        </WidgetScaleContext.Provider>
      </div>
    </div>
  );
};
