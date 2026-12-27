import { useCanvasCleanup } from '@irdashies/domain/canvas/useCanvasCleanup';
import { useWidgetScale } from '@irdashies/domain/widgetPresentation/WidgetScale';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type {
  Driver,
  MapDriverStatusByCarIdx,
  Sector,
  TrackMapConfig,
} from '@irdashies/types';
import {
  useSessionTrackDrawing,
  type TrackDrawing,
} from '@irdashies/domain/track';
import { getColor, getTailwindStyle } from '@irdashies/utils/colors';
import { validateImageDataUrl } from '@irdashies/utils/imageDataUrl';
import { shouldShowTrack } from '@irdashies/domain/track/tracks/brokenTracks';
import { TrackDebug } from './TrackDebug';
import { useStartFinishLine } from './hooks/useStartFinishLine';
import {
  setupCanvasContext,
  drawTrack,
  positionOnPitRoad,
  drawStartFinishLine,
  drawTurnNames,
  drawDrivers,
  drawSectorColors,
  drawSectorDividers,
  drawPitExitMarker,
  drawPitExitRange,
  compareDriverDrawOrder,
  type PositionedTrackDriver,
} from './trackDrawingUtils';
import {
  pitExitTrafficLines,
  type PitExitMarker,
} from './hooks/usePitExitMarker';
import {
  progressToTrackPoint,
  useProgressAnimation,
} from './useProgressAnimation';

import type { SectorColor } from '@irdashies/context';
import { useTrackStateSnapshot, useCarIdxOffTrack } from '@irdashies/context';

const EMPTY_PIT_STATE: readonly boolean[] = [];

interface DriverIdentity {
  driver: Driver;
  isPlayer: boolean;
  classPosition?: number;
}

export interface TrackProps {
  trackId: number;
  drivers: TrackDriver[];
  driverIdentities?: DriverIdentity[];
  turnLabels?: TrackMapConfig['turnLabels'];
  showCarNumbers?: boolean;
  showPitRoad?: boolean;
  driverStatus?: MapDriverStatusByCarIdx;
  displayMode?: 'carNumber' | 'sessionPosition' | 'livePosition';
  invertTrackColors?: boolean;
  driverCircleSize?: number;
  playerCircleSize?: number;
  trackmapFontSize?: number;
  trackLineWidth?: number;
  trackOutlineWidth?: number;
  highlightColor?: number;
  invertLeaderColor?: boolean;
  debug?: boolean;
  isMinimalTrack?: boolean;
  isMinimalCar?: boolean;
  sectors?: Sector[];
  sectorColors?: SectorColor[];
  currentSectorIdx?: number;
  playerIconDataUrl?: string | null;
  driverLivePositions?: Record<number, number>;
  /** Caps redraws, e.g. for a map docked in the Gantry. */
  maxFps?: number;
  pitExit?: PitExitMarker | null;
}

export interface TrackDriver extends DriverIdentity {
  progress: number;
}

const TRACK_DRAWING_WIDTH = 1920;
const TRACK_DRAWING_HEIGHT = 1080;
const DEFAULT_TURN_LABELS: TrackMapConfig['turnLabels'] = {
  enabled: false,
  labelType: 'both',
  highContrast: true,
  labelFontSize: 100,
};

/** Mount canvas effects only once the requested drawing is available. */
export const TrackCanvas = (props: TrackProps) => {
  const turnLabels = props.turnLabels ?? DEFAULT_TURN_LABELS;
  const drawnTrackWidth = props.isMinimalTrack
    ? (props.trackLineWidth ?? 20)
    : Math.max(props.trackLineWidth ?? 20, props.trackOutlineWidth ?? 40);
  const drawing = useSessionTrackDrawing(
    props.trackId,
    turnLabels.enabled
      ? {
          fontScale: turnLabels.labelFontSize / 100,
          trackWidth: drawnTrackWidth,
        }
      : undefined
  );
  return drawing ? (
    <LoadedTrackCanvas key={props.trackId} {...props} trackDrawing={drawing} />
  ) : null;
};

const LoadedTrackCanvas = ({
  trackId,
  drivers,
  driverIdentities,
  turnLabels = DEFAULT_TURN_LABELS,
  showCarNumbers = true,
  showPitRoad = false,
  driverStatus,
  displayMode = 'carNumber',
  invertTrackColors = false,
  driverCircleSize = 40,
  playerCircleSize = 40,
  trackmapFontSize = 100,
  trackLineWidth = 20,
  trackOutlineWidth = 40,
  highlightColor,
  invertLeaderColor = false,
  debug,
  isMinimalTrack = false,
  isMinimalCar = false,
  sectors,
  sectorColors,
  currentSectorIdx,
  playerIconDataUrl: rawPlayerIconDataUrl = null,
  driverLivePositions = {},
  maxFps,
  pitExit = null,
  trackDrawing,
}: TrackProps & { trackDrawing: TrackDrawing }) => {
  const playerIconDataUrl = useMemo(
    () => validateImageDataUrl(rawPlayerIconDataUrl),
    [rawPlayerIconDataUrl]
  );
  const widgetScale = useWidgetScale();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const canvasInvalidatedRef = useRef(false);
  const cacheCanvasRef = useRef<HTMLCanvasElement | null>(null);
  useCanvasCleanup(canvasRef, cacheCanvasRef);
  const debounceResizeRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined
  );
  const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 });
  const playerIconElRef = useRef<HTMLImageElement>(null);
  const playerPitBadgeRef = useRef<HTMLDivElement>(null);

  const shouldShow = shouldShowTrack(trackId, trackDrawing);

  const driversOffTrack = useCarIdxOffTrack();
  const trackState = useTrackStateSnapshot();
  const carIdxIsOnPitRoad = trackState?.carIdxOnPitRoad ?? EMPTY_PIT_STATE;
  const pitRoad = showPitRoad ? trackDrawing.pitRoad : undefined;

  // Memoize Path2D objects to avoid re-creating them on every render
  const insidePath = trackDrawing?.active?.inside;
  const startFinishLinePath = trackDrawing?.startFinish?.line;
  // Stable refs for sector color drawing (only change when track changes)
  const trackPathPoints = trackDrawing?.active?.trackPathPoints;
  const totalLength = trackDrawing?.active?.totalLength;
  const sfDirection = trackDrawing?.startFinish?.direction;
  const sfIntersectionLength = trackDrawing?.startFinish?.point?.length;
  const pitExitPointRef = useRef({ x: 0, y: 0 });
  const pitExitTraffic = useMemo(
    () =>
      pitExit
        ? pitExitTrafficLines(
            pitExit,
            (carIdx) =>
              drivers.find((entry) => entry.driver.CarIdx === carIdx)?.driver
                .CarNumber
          )
        : [],
    [pitExit, drivers]
  );
  const projectProgress = useMemo(
    () =>
      trackPathPoints && totalLength && sfIntersectionLength !== undefined
        ? (progress: number, output: { x: number; y: number }) =>
            progressToTrackPoint(
              progress,
              trackPathPoints,
              totalLength,
              sfIntersectionLength,
              sfDirection,
              output
            )
        : null,
    [trackPathPoints, totalLength, sfIntersectionLength, sfDirection]
  );
  const path2DObjects = useMemo(() => {
    if (!insidePath || !startFinishLinePath) return null;

    const pitPath = pitRoad?.length
      ? new Path2D('M' + pitRoad.map(({ x, y }) => `${x},${y}`).join('L'))
      : undefined;
    return {
      inside: new Path2D(insidePath),
      startFinish: new Path2D(startFinishLinePath),
      pitRoad: pitPath,
    };
  }, [insidePath, startFinishLinePath, pitRoad]);

  // Fall back to deriving identities from drivers when not provided (e.g. stories)
  const resolvedIdentities = driverIdentities ?? drivers;

  // Calculate if this is a multi-class race — depends on stable identities
  const isMultiClass = useMemo(() => {
    if (!resolvedIdentities || resolvedIdentities.length === 0) return false;
    const uniqueClassIds = new Set(
      resolvedIdentities.map(({ driver }) => driver.CarClassID)
    );
    return uniqueClassIds.size > 1;
  }, [resolvedIdentities]);

  // Memoize color calculations — depends on stable identities, so this
  // only recomputes when the driver roster actually changes.
  const driverColors = useMemo(() => {
    const colors: Record<number, { fill: string; text: string }> = {};

    resolvedIdentities?.forEach(({ driver, isPlayer }) => {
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
  }, [resolvedIdentities, isMultiClass, highlightColor]);

  // Get start/finish line calculations
  const startFinishLine = useStartFinishLine({
    startFinishPoint: trackDrawing?.startFinish?.point,
    trackPathPoints: trackDrawing?.active?.trackPathPoints,
  });

  // Snapshot-level collection setup. RAF frames mutate only position/progress.
  const positionedDrivers = useMemo<
    (PositionedTrackDriver & { interpolationIndex: number })[]
  >(() => {
    return drivers
      .map(
        (
          { driver, progress, isPlayer, classPosition },
          interpolationIndex
        ) => ({
          driver,
          progress,
          isPlayer,
          classPosition,
          sessionPosition: classPosition,
          position: { x: 0, y: 0 },
          onPitRoadPath: false,
          textMetricsCache: { font: '', text: '', visualOffset: 0 },
          interpolationIndex,
        })
      )
      .sort((a, b) => compareDriverDrawOrder(a, b, carIdxIsOnPitRoad));
  }, [drivers, carIdxIsOnPitRoad]);

  // Canvas setup and resize handling
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const resize = () => {
      if (!canvas) return;

      // Get device pixel ratio for high-DPI displays
      const dpr = (window.devicePixelRatio || 1) * widgetScale;
      const { clientWidth: width, clientHeight: height } = canvas;

      // Set the actual canvas size in memory (scaled up for high-DPI)
      canvasInvalidatedRef.current = true;
      canvas.width = width * dpr;
      canvas.height = height * dpr;

      // Apply device pixel ratio scaling to the context
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.setTransform(1, 0, 0, 1, 0, 0); // Reset transform
        ctx.scale(dpr, dpr); // Apply DPR scaling
      }
      // Update state to trigger redraw
      setCanvasSize({ width, height });
    };

    resize();

    // Use ResizeObserver to watch the canvas container
    const resizeObserver = new ResizeObserver(() => {
      // Clear existing timeout
      if (debounceResizeRef.current) {
        clearTimeout(debounceResizeRef.current);
      }

      // Set new timeout
      debounceResizeRef.current = setTimeout(() => {
        resize();
      }, 50);
    });

    // Observe the canvas element itself
    resizeObserver.observe(canvas);

    // Add window resize listener as fallback
    const handleWindowResize = () => {
      if (debounceResizeRef.current) {
        clearTimeout(debounceResizeRef.current);
      }
      debounceResizeRef.current = setTimeout(() => {
        resize();
      }, 50);
    };

    window.addEventListener('resize', handleWindowResize);

    return () => {
      resizeObserver.disconnect();
      window.removeEventListener('resize', handleWindowResize);
      if (debounceResizeRef.current) {
        clearTimeout(debounceResizeRef.current);
      }
      if (cacheCanvasRef.current) {
        cacheCanvasRef.current.width = 0;
        cacheCanvasRef.current.height = 0;
        cacheCanvasRef.current = null;
      }
    };
  }, [trackId, widgetScale]);

  // Static layer — redraws only when track settings, size, or appearance change
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !path2DObjects) return;
    if (canvasSize.width === 0 || canvasSize.height === 0) return;

    if (!cacheCanvasRef.current) {
      cacheCanvasRef.current = document.createElement('canvas');
    }
    const cacheCanvas = cacheCanvasRef.current;
    const cacheCtx = cacheCanvas.getContext('2d');
    if (!cacheCtx) return;

    cacheCanvas.width = canvas.width;
    cacheCanvas.height = canvas.height;

    const maxCircleSize = Math.max(driverCircleSize, playerCircleSize);
    const scaleX = canvasSize.width / (TRACK_DRAWING_WIDTH + 2 * maxCircleSize);
    const scaleY =
      canvasSize.height / (TRACK_DRAWING_HEIGHT + 2 * maxCircleSize);
    const scale = Math.min(scaleX, scaleY);
    const offsetX = (canvasSize.width - TRACK_DRAWING_WIDTH * scale) / 2;
    const offsetY = (canvasSize.height - TRACK_DRAWING_HEIGHT * scale) / 2;

    const dpr = (window.devicePixelRatio || 1) * widgetScale;
    cacheCtx.setTransform(1, 0, 0, 1, 0, 0);
    cacheCtx.scale(dpr, dpr);

    setupCanvasContext(cacheCtx, scale, offsetX, offsetY, isMinimalTrack);
    drawTrack(
      cacheCtx,
      path2DObjects,
      invertTrackColors,
      trackLineWidth,
      trackOutlineWidth,
      isMinimalTrack
    );

    if (
      sectors &&
      trackPathPoints &&
      totalLength &&
      sfIntersectionLength !== undefined &&
      sfDirection
    ) {
      if (sectorColors) {
        drawSectorColors(
          cacheCtx,
          trackPathPoints,
          totalLength,
          sfIntersectionLength,
          sfDirection,
          sectors,
          sectorColors,
          trackLineWidth,
          currentSectorIdx
        );
      }
      drawSectorDividers(
        cacheCtx,
        trackPathPoints,
        totalLength,
        sfIntersectionLength,
        sfDirection,
        sectors,
        trackLineWidth
      );
    }

    drawStartFinishLine(cacheCtx, startFinishLine);
    drawTurnNames(cacheCtx, trackDrawing.turns, turnLabels);

    cacheCtx.restore();

    // The static blit clears cars too; restore the dynamic layer this commit.
    canvasInvalidatedRef.current = true;
    // Blit to main canvas so static-only changes are visible immediately
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(cacheCanvas, 0, 0);
      ctx.restore();
    }
  }, [
    path2DObjects,
    trackDrawing?.turns,
    turnLabels,
    canvasSize,
    widgetScale,
    invertTrackColors,
    trackLineWidth,
    trackOutlineWidth,
    trackmapFontSize,
    startFinishLine,
    driverCircleSize,
    playerCircleSize,
    isMinimalTrack,
    sectors,
    sectorColors,
    currentSectorIdx,
    trackPathPoints,
    totalLength,
    sfDirection,
    sfIntersectionLength,
  ]);

  // Dynamic layer — interpolates and paints imperatively between 25 Hz snapshots.
  useProgressAnimation(
    drivers,
    (progressValues, count) => {
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (!canvas || !ctx || !cacheCanvasRef.current) return;
      if (canvasSize.width === 0 || canvasSize.height === 0) return;
      if (
        !trackPathPoints ||
        !totalLength ||
        sfIntersectionLength === undefined
      )
        return;

      for (const entry of positionedDrivers) {
        if (entry.interpolationIndex >= count) continue;
        const progress = progressValues[entry.interpolationIndex];
        entry.progress = progress;
        const carIdx = entry.driver.CarIdx;
        entry.onPitRoadPath =
          !!pitRoad &&
          positionOnPitRoad(
            pitRoad,
            progress,
            carIdxIsOnPitRoad[carIdx],
            trackState?.carIdxTrackSurface?.[carIdx],
            entry.position
          );
        if (entry.onPitRoadPath) continue;
        progressToTrackPoint(
          progress,
          trackPathPoints,
          totalLength,
          sfIntersectionLength,
          sfDirection,
          entry.position
        );
      }

      // Blit static cache (identity transform to avoid double DPR scaling)
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(cacheCanvasRef.current, 0, 0);
      ctx.restore();

      const maxCircleSize = Math.max(driverCircleSize, playerCircleSize);
      const scaleX =
        canvasSize.width / (TRACK_DRAWING_WIDTH + 2 * maxCircleSize);
      const scaleY =
        canvasSize.height / (TRACK_DRAWING_HEIGHT + 2 * maxCircleSize);
      const scale = Math.min(scaleX, scaleY);
      const offsetX = (canvasSize.width - TRACK_DRAWING_WIDTH * scale) / 2;
      const offsetY = (canvasSize.height - TRACK_DRAWING_HEIGHT * scale) / 2;

      setupCanvasContext(ctx, scale, offsetX, offsetY, isMinimalCar);
      let pitExitAnchor = -1;
      if (pitExit && projectProgress) {
        for (const entry of positionedDrivers) {
          if (entry.driver.CarIdx !== pitExit.anchorCarIdx) continue;
          pitExitAnchor = entry.progress;
          drawPitExitRange(
            ctx,
            pitExit,
            pitExitAnchor,
            projectProgress,
            trackLineWidth,
            invertTrackColors,
            pitExitPointRef.current
          );
          break;
        }
      }
      const hasIconOverlay = !!playerIconDataUrl;
      drawDrivers(
        ctx,
        positionedDrivers,
        driverColors,
        invertLeaderColor,
        driversOffTrack,
        driverCircleSize,
        playerCircleSize,
        trackmapFontSize,
        showCarNumbers,
        displayMode,
        driverLivePositions,
        carIdxIsOnPitRoad,
        hasIconOverlay,
        driverStatus
      );
      if (pitExit && projectProgress && pitExitAnchor >= 0) {
        drawPitExitMarker(
          ctx,
          pitExit,
          pitExitAnchor,
          projectProgress,
          playerCircleSize * 1.35,
          playerCircleSize * 0.8 * (trackmapFontSize / 100),
          pitExitPointRef.current,
          pitExitTraffic
        );
      }
      ctx.restore();

      // Position the icon overlay imperatively — mutating transform/dimensions
      // directly avoids a React render on every position tick.
      const iconEl = playerIconElRef.current;
      const pitEl = playerPitBadgeRef.current;
      if (!hasIconOverlay) {
        if (iconEl) iconEl.style.display = 'none';
        if (pitEl) pitEl.style.display = 'none';
        return;
      }
      let playerEntry: PositionedTrackDriver | undefined;
      for (const entry of positionedDrivers) {
        if (entry.isPlayer) {
          playerEntry = entry;
          break;
        }
      }
      if (!playerEntry) {
        if (iconEl) iconEl.style.display = 'none';
        if (pitEl) pitEl.style.display = 'none';
        return;
      }
      const radius = playerCircleSize * scale;
      const screenX = playerEntry.position.x * scale + offsetX - radius;
      const screenY = playerEntry.position.y * scale + offsetY - radius;
      const size = radius * 2;
      if (iconEl) {
        iconEl.style.transform = `translate(${screenX}px, ${screenY}px)`;
        iconEl.style.width = `${size}px`;
        iconEl.style.height = `${size}px`;
        iconEl.style.display = '';
      }
      const onPitRoad = !!carIdxIsOnPitRoad?.[playerEntry.driver.CarIdx];
      if (pitEl) {
        if (onPitRoad) {
          pitEl.style.transform = `translate(${screenX}px, ${screenY}px)`;
          pitEl.style.width = `${size}px`;
          pitEl.style.height = `${size}px`;
          pitEl.style.fontSize = `${size * 0.6}px`;
          pitEl.style.display = '';
        } else {
          pitEl.style.display = 'none';
        }
      }
    },
    maxFps,
    canvasInvalidatedRef
  );

  const renderIconOverlay = () =>
    playerIconDataUrl ? (
      <>
        <img
          ref={playerIconElRef}
          src={playerIconDataUrl}
          alt=""
          className="absolute top-0 left-0 pointer-events-none origin-top-left will-change-transform"
          style={{ display: 'none' }}
        />
        <div
          ref={playerPitBadgeRef}
          className="absolute top-0 left-0 pointer-events-none flex items-center justify-center font-bold text-white origin-top-left will-change-transform"
          style={{
            display: 'none',
            background: 'rgba(0, 0, 0, 0.6)',
            borderRadius: '50%',
          }}
        >
          P
        </div>
      </>
    ) : null;

  // Development/Storybook mode - show debug info and canvas
  if (debug) {
    return (
      <div className="overflow-hidden w-full h-full relative">
        <TrackDebug trackId={trackId} trackDrawing={trackDrawing} />
        <canvas
          className="will-change-transform w-full h-full"
          ref={canvasRef}
        ></canvas>
        {renderIconOverlay()}
      </div>
    );
  }

  // Hide broken tracks in production
  if (!shouldShow) return null;

  return (
    <div className="overflow-hidden w-full h-full relative">
      <canvas
        className="will-change-transform w-full h-full"
        ref={canvasRef}
      ></canvas>
      {renderIconOverlay()}
    </div>
  );
};
