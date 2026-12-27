import { useCanvasCleanup } from '@irdashies/domain/canvas/useCanvasCleanup';
import { useWidgetScale } from '@irdashies/domain/widgetPresentation/WidgetScale';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { TrackDriver } from './TrackCanvas';
import type { TrackDrawing } from '@irdashies/domain/track';
import { getColor, getTailwindStyle } from '@irdashies/utils/colors';
import { useCarIdxOffTrack } from '@irdashies/context';
import { progressToFlatX, useProgressAnimation } from './useProgressAnimation';
import {
  drawPitExitMarker,
  drawPitExitRange,
  getCachedTextVisualOffset,
} from './trackDrawingUtils';
import {
  pitExitTrafficLines,
  type PitExitMarker,
} from './hooks/usePitExitMarker';

export interface FlatTrackMapCanvasProps {
  trackDrawing: TrackDrawing;
  drivers: TrackDriver[];
  highlightColor?: number;
  invertLeaderColor?: boolean;
  showCarNumbers?: boolean;
  displayMode?: 'carNumber' | 'sessionPosition' | 'livePosition';
  driverCircleSize?: number;
  playerCircleSize?: number;
  trackmapFontSize?: number;
  trackLineWidth?: number;
  trackOutlineWidth?: number;
  invertTrackColors?: boolean;
  driverLivePositions?: Record<number, number>;
  carIdxIsOnPitRoad?: readonly boolean[];
  /** Caps redraws, e.g. for a map docked in the Gantry. */
  maxFps?: number;
  pitExit?: PitExitMarker | null;
}

const HORIZONTAL_PADDING = 40; // Fixed padding on each side

export const FlatTrackMapCanvas = ({
  drivers,
  highlightColor,
  invertLeaderColor = false,
  showCarNumbers = true,
  displayMode = 'carNumber',
  driverCircleSize = 40,
  playerCircleSize = 40,
  trackmapFontSize = 100,
  trackLineWidth = 20,
  trackOutlineWidth = 40,
  invertTrackColors = false,
  driverLivePositions = [0, 0],
  carIdxIsOnPitRoad = [],
  maxFps,
  pitExit = null,
}: FlatTrackMapCanvasProps) => {
  const widgetScale = useWidgetScale();
  const canvasInvalidatedRef = useRef(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useCanvasCleanup(canvasRef);
  const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 });
  const driversOffTrack = useCarIdxOffTrack();
  const debounceResizeRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined
  );

  const isMultiClass = useMemo(() => {
    if (!drivers || drivers.length === 0) return false;
    const uniqueClassIds = new Set(
      drivers.map(({ driver }) => driver.CarClassID)
    );
    return uniqueClassIds.size > 1;
  }, [drivers]);

  const driverColors = useMemo(() => {
    const colors: Record<number, { fill: string; text: string }> = {};
    drivers?.forEach(({ driver, isPlayer }) => {
      if (isPlayer) {
        if (highlightColor) {
          const highlightColorHex = `#${highlightColor.toString(16).padStart(6, '0')}`;
          colors[driver.CarIdx] = { fill: highlightColorHex, text: 'white' };
        } else {
          colors[driver.CarIdx] = { fill: getColor('amber'), text: 'white' };
        }
      } else {
        const style = getTailwindStyle(
          driver.CarClassColor,
          undefined,
          isMultiClass
        );
        colors[driver.CarIdx] = { fill: style.canvasFill, text: 'white' };
      }
    });
    return colors;
  }, [drivers, isMultiClass, highlightColor]);

  const pitExitPointRef = useRef({ x: 0, y: 0 });
  // One line: the strip has little room below the track.
  const pitExitTraffic = useMemo(() => {
    if (!pitExit) return [];
    const lines = pitExitTrafficLines(
      pitExit,
      (carIdx) =>
        drivers.find((entry) => entry.driver.CarIdx === carIdx)?.driver
          .CarNumber
    );
    return lines.length > 0 ? [lines.join('  |  ')] : [];
  }, [pitExit, drivers]);
  const projectProgress = useMemo(() => {
    const usableWidth = canvasSize.width - HORIZONTAL_PADDING * 2;
    const centerY = canvasSize.height / 2;
    return (progress: number, output: { x: number; y: number }) => {
      output.x = progressToFlatX(progress, HORIZONTAL_PADDING, usableWidth);
      output.y = centerY;
    };
  }, [canvasSize.width, canvasSize.height]);

  const orderedDrivers = useMemo(
    () =>
      drivers
        .map((entry, interpolationIndex) => ({
          ...entry,
          interpolationIndex,
          textMetricsCache: { font: '', text: '', visualOffset: 0 },
        }))
        .sort((a, b) => Number(a.isPlayer) - Number(b.isPlayer)),
    [drivers]
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const resize = () => {
      const dpr = (window.devicePixelRatio || 1) * widgetScale;
      const { clientWidth: width, clientHeight: height } = canvas;
      canvasInvalidatedRef.current = true;
      canvas.width = width * dpr;
      canvas.height = height * dpr;

      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.scale(dpr, dpr);
      }
      setCanvasSize({ width, height });
    };

    resize();

    const handleResize = () => {
      if (debounceResizeRef.current) {
        clearTimeout(debounceResizeRef.current);
      }
      debounceResizeRef.current = setTimeout(() => {
        resize();
      }, 50);
    };

    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(canvas);
    // Also observe the parent container
    if (canvas.parentElement) {
      resizeObserver.observe(canvas.parentElement);
    }
    window.addEventListener('resize', handleResize);

    return () => {
      resizeObserver.disconnect();
      window.removeEventListener('resize', handleResize);
      if (debounceResizeRef.current) {
        clearTimeout(debounceResizeRef.current);
      }
    };
  }, [widgetScale]);

  const drawFrame = (progressValues: Float64Array, count: number) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || canvasSize.width === 0) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const centerY = canvasSize.height / 2;
    const usableWidth = canvasSize.width - HORIZONTAL_PADDING * 2;
    const trackStartX = HORIZONTAL_PADDING;
    const trackEndX = canvasSize.width - HORIZONTAL_PADDING;

    const outlineColor = invertTrackColors ? 'white' : 'black';
    const trackColor = invertTrackColors ? 'black' : 'white';

    // Draw horizontal track line with outline (matching curved track map)
    const circleScale = 0.25; // Scale factor to match curved map coordinate space
    const scaledTrackLineWidth = trackLineWidth * circleScale;
    const scaledOutlineWidth = trackOutlineWidth * circleScale;

    // First draw outline
    ctx.strokeStyle = outlineColor;
    ctx.lineWidth = scaledOutlineWidth;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(trackStartX, centerY);
    ctx.lineTo(trackEndX, centerY);
    ctx.stroke();

    // Then draw track on top
    ctx.strokeStyle = trackColor;
    ctx.lineWidth = scaledTrackLineWidth;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(trackStartX, centerY);
    ctx.lineTo(trackEndX, centerY);
    ctx.stroke();

    // Draw start/finish line
    ctx.strokeStyle = getColor('red');
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(HORIZONTAL_PADDING, centerY - 10);
    ctx.lineTo(HORIZONTAL_PADDING, centerY + 10);
    ctx.stroke();

    // Draw checkered flag above the line
    const flagSize = 8;
    const flagY = centerY - 25;
    const flagX = HORIZONTAL_PADDING - flagSize;

    // Draw 2x2 checkered pattern
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < 2; col++) {
        const isBlack = (row + col) % 2 === 0;
        ctx.fillStyle = isBlack ? 'black' : 'white';
        ctx.fillRect(
          flagX + col * flagSize,
          flagY + row * flagSize,
          flagSize,
          flagSize
        );
      }
    }

    // Add border around flag
    ctx.strokeStyle = 'black';
    ctx.lineWidth = 1;
    ctx.strokeRect(flagX, flagY, flagSize * 2, flagSize * 2);

    let pitExitAnchor = -1;
    if (pitExit) {
      for (const entry of orderedDrivers) {
        if (entry.driver.CarIdx !== pitExit.anchorCarIdx) continue;
        if (entry.interpolationIndex >= count) break;
        pitExitAnchor = progressValues[entry.interpolationIndex];
        drawPitExitRange(
          ctx,
          pitExit,
          pitExitAnchor,
          projectProgress,
          scaledTrackLineWidth,
          invertTrackColors,
          pitExitPointRef.current
        );
        break;
      }
    }

    // Draw drivers
    // Apply scale factor to match curved track map proportions
    for (const orderedDriver of orderedDrivers) {
      const { driver, isPlayer, classPosition, interpolationIndex } =
        orderedDriver;
      if (interpolationIndex >= count) continue;
      const color = driverColors[driver.CarIdx];
      if (!color) continue;

      const x = progressToFlatX(
        progressValues[interpolationIndex],
        HORIZONTAL_PADDING,
        usableWidth
      );
      const radius =
        (isPlayer ? playerCircleSize : driverCircleSize) * circleScale;
      const fontSize = radius * (trackmapFontSize / 100);
      const originalColor = color.fill;
      let fillColor = color.fill;
      let textColor = color.text;
      const livePosition = driverLivePositions[driver.CarIdx] ?? classPosition;

      // highlight leader?
      if (!isPlayer && invertLeaderColor && livePosition === 1) {
        fillColor = 'white';
        textColor = originalColor;
      }

      // on pit road?
      const onPitRoad = !!carIdxIsOnPitRoad?.[driver.CarIdx];
      if (onPitRoad) {
        fillColor = '#999999';
        textColor = 'white';
      }

      ctx.fillStyle = fillColor;
      ctx.beginPath();
      ctx.arc(x, centerY, radius, 0, 2 * Math.PI);
      ctx.fill();

      // draw a border?
      if (driversOffTrack[driver.CarIdx]) {
        ctx.strokeStyle = getColor('yellow', 400);
        ctx.lineWidth = 4;
        ctx.stroke();
      } else if (!isPlayer && invertLeaderColor && livePosition === 1) {
        ctx.strokeStyle = originalColor;
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      if (showCarNumbers) {
        ctx.fillStyle = textColor;
        ctx.font = `${fontSize}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        let displayText;
        if (onPitRoad) {
          displayText = 'P';
        } else if (displayMode === 'livePosition') {
          displayText =
            livePosition !== undefined && livePosition > 0
              ? livePosition.toString()
              : '';
        } else if (displayMode === 'sessionPosition') {
          displayText =
            classPosition !== undefined && classPosition > 0
              ? classPosition.toString()
              : '';
        } else {
          displayText = driver.CarNumber;
        }
        if (displayText) {
          const cache = orderedDriver.textMetricsCache;
          const visualOffset = getCachedTextVisualOffset(
            ctx,
            displayText,
            cache
          );
          ctx.fillText(displayText, x, centerY + visualOffset);
        }
      }
    }

    if (pitExit && pitExitAnchor >= 0) {
      drawPitExitMarker(
        ctx,
        pitExit,
        pitExitAnchor,
        projectProgress,
        playerCircleSize * circleScale * 1.35,
        playerCircleSize * circleScale * 0.8 * (trackmapFontSize / 100),
        pitExitPointRef.current,
        pitExitTraffic
      );
    }
  };
  useProgressAnimation(drivers, drawFrame, maxFps, canvasInvalidatedRef);

  return (
    <div className="w-full h-full">
      <canvas ref={canvasRef} className="w-full h-full" />
    </div>
  );
};
