import type { ReactNode } from 'react';

/** Narrower than this, two rows of squares blur into a grey line. */
const MIN_CHECKERED_WIDTH = 8;
const ACCENT_LINE_WIDTH = 2;
/** Leaves at least 2px of border colour on each side of the accent line. */
const MIN_OUTLINED_WIDTH = 6;
const STRIPE_WIDTH = 6;
// Cuts out the middle of an overlay so only the border area is painted.
// Prefixed mask properties also work in older OBS browser sources.
const BORDER_ONLY_MASK = {
  WebkitMask:
    'linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0)',
  WebkitMaskComposite: 'xor',
};

export interface FlagContourProps {
  children: ReactNode;
  compactMode?: boolean;
  flags?: { enabled: boolean };
  flagColor?: string;
  pattern?: 'solid' | 'checkered' | 'outlined' | 'striped';
  /** Outlined: the line through the middle. Striped: every other stripe. */
  accentColor?: string;
  backgroundOpacity?: number;
  borderWidth?: number;
  /**
   * Shrink the box to its content and anchor it to one side, so new
   * columns widen it away from that side ('right' grows to the left).
   */
  fit?: 'left' | 'right';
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
  fit,
}: FlagContourProps) => {
  const isCheckered = flags.enabled && pattern === 'checkered';
  const isOutlined = flags.enabled && pattern === 'outlined';
  const isStriped = flags.enabled && pattern === 'striped';
  let width = borderWidth;
  if (isCheckered) width = Math.max(borderWidth, MIN_CHECKERED_WIDTH);
  if (isOutlined) width = Math.max(borderWidth, MIN_OUTLINED_WIDTH);
  // Patterned borders only reserve their space here; an overlay paints them.
  const borderColor = isCheckered || isStriped ? 'transparent' : flagColor;
  // Two squares across the border width, and a tile is two squares.
  const tileSize = width;

  const containerClassName = `${fit ? 'w-fit' : 'w-full'} bg-slate-800/(--bg-opacity) rounded-sm ${
    !compactMode ? 'p-2' : ''
  } overflow-hidden ${flags.enabled ? 'border-solid' : ''}`;

  const containerStyle = {
    ['--bg-opacity' as string]: `${backgroundOpacity}%`,
    ...(flags.enabled &&
      borderColor && { borderColor, borderWidth: `${width}px` }),
  };

  return (
    <div
      className={
        fit
          ? `relative w-fit ${fit === 'right' ? 'ml-auto' : 'mr-auto'}`
          : 'relative w-full'
      }
    >
      <div className={containerClassName} style={containerStyle}>
        {children}
      </div>
      {isCheckered && (
        // Sibling of the container, whose overflow-hidden would clip it.
        <div
          aria-hidden
          data-testid="checkered-contour"
          className="pointer-events-none absolute inset-0 rounded-sm"
          style={{
            padding: `${width}px`,
            background: `repeating-conic-gradient(#fff 0 25%, #000 0 50%) 0 0 / ${tileSize}px ${tileSize}px`,
            ...BORDER_ONLY_MASK,
          }}
        />
      )}
      {isStriped && (
        <div
          aria-hidden
          data-testid="striped-contour"
          className="pointer-events-none absolute inset-0 rounded-sm"
          style={{
            padding: `${width}px`,
            // Diagonal, so the stripes show on the vertical sides too.
            background: `repeating-linear-gradient(45deg, ${flagColor} 0 ${STRIPE_WIDTH}px, ${accentColor} 0 ${STRIPE_WIDTH * 2}px)`,
            ...BORDER_ONLY_MASK,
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
