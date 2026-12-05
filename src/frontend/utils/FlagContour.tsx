import type { ReactNode } from 'react';

/** Narrower than this, two rows of squares blur into a grey line. */
const MIN_CHECKERED_WIDTH = 8;
const ACCENT_LINE_WIDTH = 2;
/** Leaves at least 2px of border colour on each side of the accent line. */
const MIN_OUTLINED_WIDTH = 6;

export interface FlagContourProps {
  children: ReactNode;
  compactMode?: boolean;
  flags?: { enabled: boolean };
  flagColor?: string;
  pattern?: 'solid' | 'checkered' | 'outlined';
  /** Colour of the line through the middle of an outlined border. */
  accentColor?: string;
  backgroundOpacity?: number;
  borderWidth?: number;
}

export const FlagContour = ({
  children,
  compactMode = false,
  flags = { enabled: false },
  flagColor,
  pattern = 'solid',
  accentColor = '#ffffff',
  backgroundOpacity = 0,
  borderWidth = 5,
}: FlagContourProps) => {
  const isCheckered = flags.enabled && pattern === 'checkered';
  const isOutlined = flags.enabled && pattern === 'outlined';
  let width = borderWidth;
  if (isCheckered) width = Math.max(borderWidth, MIN_CHECKERED_WIDTH);
  if (isOutlined) width = Math.max(borderWidth, MIN_OUTLINED_WIDTH);
  // A checkered border only reserves its space here; the overlay paints it.
  const borderColor = isCheckered ? 'transparent' : flagColor;
  // Two squares across the border width, and a tile is two squares.
  const tileSize = width;

  const containerClassName = `w-full bg-slate-800/(--bg-opacity) rounded-sm ${
    !compactMode ? 'p-2' : ''
  } overflow-hidden ${flags.enabled ? 'border-solid' : ''}`;

  const containerStyle = {
    ['--bg-opacity' as string]: `${backgroundOpacity}%`,
    ...(flags.enabled &&
      borderColor && { borderColor, borderWidth: `${width}px` }),
  };

  return (
    <div className="relative w-full">
      <div className={containerClassName} style={containerStyle}>
        {children}
      </div>
      {isCheckered && (
        // Sibling of the container, whose overflow-hidden would clip it.
        // The mask cuts out the middle so only the border area is painted.
        // Prefixed mask properties also work in older OBS browser sources.
        <div
          aria-hidden
          data-testid="checkered-contour"
          className="pointer-events-none absolute inset-0 rounded-sm"
          style={{
            padding: `${width}px`,
            background: `repeating-conic-gradient(#fff 0 25%, #000 0 50%) 0 0 / ${tileSize}px ${tileSize}px`,
            WebkitMask:
              'linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0)',
            WebkitMaskComposite: 'xor',
          }}
        />
      )}
      {isOutlined && (
        <div
          aria-hidden
          data-testid="outlined-contour"
          className="pointer-events-none absolute rounded-sm border-2 border-solid"
          style={{
            inset: `${(width - ACCENT_LINE_WIDTH) / 2}px`,
            borderColor: accentColor,
          }}
        />
      )}
    </div>
  );
};
FlagContour.displayName = 'FlagContour';
