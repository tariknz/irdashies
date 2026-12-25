import { getColor } from '@irdashies/utils/colors';
import { TrackLocation } from '@irdashies/types';
import type { TrackDriver } from './TrackCanvas';
import type { TrackDrawing } from '@irdashies/domain/track';
import type {
  MapDriverStatus,
  MapDriverStatusByCarIdx,
  Sector,
  TrackMapConfig,
} from '@irdashies/types';
import type { SectorColor } from '@irdashies/context';

export interface TextMetricsCache {
  font: string;
  text: string;
  visualOffset: number;
}

export const getCachedTextVisualOffset = (
  ctx: CanvasRenderingContext2D,
  text: string,
  cache: TextMetricsCache
) => {
  const font = ctx.font;
  if (cache.font !== font || cache.text !== text) {
    const metrics = ctx.measureText(text);
    cache.font = font;
    cache.text = text;
    cache.visualOffset =
      (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2;
  }
  return cache.visualOffset;
};

export const setupCanvasContext = (
  ctx: CanvasRenderingContext2D,
  scale: number,
  offsetX: number,
  offsetY: number,
  isMinimal = false
) => {
  ctx.save();
  ctx.translate(offsetX, offsetY);
  ctx.scale(scale, scale);

  if (!isMinimal) {
    ctx.shadowColor = 'black';
    ctx.shadowBlur = 2;
    ctx.shadowOffsetX = 1;
    ctx.shadowOffsetY = 1;
  }
};

/** The approach and merge extend beyond the speed-limit flags in iRacing. */
export const positionOnPitRoad = (
  road: NonNullable<TrackDrawing['pitRoad']>,
  progress: number,
  onPitRoad: boolean,
  surface: number | undefined,
  output: { x: number; y: number }
): boolean => {
  if (
    !onPitRoad &&
    surface !== TrackLocation.ApproachingPits &&
    surface !== TrackLocation.InPitStall
  )
    return false;

  // Use lap progress, not time spent in the lane, so stalls and seeks work too.
  if (road.length < 2 || !(progress >= 0 && progress <= 1)) return false;
  const pct = progress < road[0].progress ? progress + 1 : progress;
  if (pct > road[road.length - 1].progress) return false;
  let low = 1;
  let high = road.length - 1;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (pct > road[mid].progress) low = mid + 1;
    else high = mid;
  }
  const start = road[low - 1];
  const end = road[low];
  const amount = (pct - start.progress) / (end.progress - start.progress);
  output.x = start.x + (end.x - start.x) * amount;
  output.y = start.y + (end.y - start.y) * amount;
  return true;
};

export const drawTrack = (
  ctx: CanvasRenderingContext2D,
  path2DObjects: { inside: Path2D | null; pitRoad?: Path2D },
  invertTrackColors: boolean,
  trackLineWidth: number,
  trackOutlineWidth: number,
  isMinimal = false
) => {
  if (!path2DObjects.inside) return;

  const outlineColor = invertTrackColors ? 'white' : 'black';
  const trackColor = invertTrackColors ? 'black' : 'white';

  if (path2DObjects.pitRoad) {
    ctx.save();
    ctx.lineJoin = 'round';
    if (!isMinimal) {
      ctx.strokeStyle = outlineColor;
      ctx.lineWidth = trackOutlineWidth * 0.65;
      ctx.stroke(path2DObjects.pitRoad);
    }
    ctx.strokeStyle = invertTrackColors ? '#475569' : '#cbd5e1';
    ctx.lineWidth = trackLineWidth * 0.65;
    ctx.stroke(path2DObjects.pitRoad);
    ctx.restore();
  }

  if (!isMinimal) {
    // Draw outline first
    ctx.strokeStyle = outlineColor;
    ctx.lineWidth = trackOutlineWidth;
    ctx.stroke(path2DObjects.inside);
  }

  // Draw track on top
  ctx.strokeStyle = trackColor;
  ctx.lineWidth = trackLineWidth;
  ctx.stroke(path2DObjects.inside);
};

export const drawStartFinishLine = (
  ctx: CanvasRenderingContext2D,
  startFinishLine: {
    point: { x: number; y: number };
    perpendicular: { x: number; y: number };
  } | null
) => {
  if (!startFinishLine) return;

  const lineLength = 60; // Length of the start/finish line
  const { point: sfPoint, perpendicular } = startFinishLine;

  // Calculate the start and end points of the line
  const startX = sfPoint.x - (perpendicular.x * lineLength) / 2;
  const startY = sfPoint.y - (perpendicular.y * lineLength) / 2;
  const endX = sfPoint.x + (perpendicular.x * lineLength) / 2;
  const endY = sfPoint.y + (perpendicular.y * lineLength) / 2;

  ctx.lineWidth = 20;
  ctx.strokeStyle = getColor('red');
  ctx.lineCap = 'square';

  // Draw the perpendicular line
  ctx.beginPath();
  ctx.moveTo(startX, startY);
  ctx.lineTo(endX, endY);
  ctx.stroke();
};

export const drawTurnNames = (
  ctx: CanvasRenderingContext2D,
  turns: TrackDrawing['turns'],
  turnLabels: TrackMapConfig['turnLabels']
) => {
  if (!turnLabels.enabled || !turns) return;

  const drawnPositions: { x: number; y: number }[] = [];

  turns.forEach((turn) => {
    const { x, y, content } = turn;
    if (!content || x === undefined || y === undefined) return;

    // type of display
    const isNumeric = /^\d+/.test(content.trim());
    if (turnLabels.labelType === 'numbers' && !isNumeric) return;
    if (turnLabels.labelType === 'names' && isNumeric) return;

    // proximity check to prevent overlap
    const scaleFactor = turnLabels.labelFontSize / 100;
    const proximityThreshold = 30 * scaleFactor;

    let yOffset = 0;
    if (!isNumeric) {
      const neighbour = drawnPositions.find((pos) => {
        const dx = pos.x - x;
        const dy = pos.y - y;
        return Math.sqrt(dx * dx + dy * dy) < proximityThreshold;
      });
      if (neighbour) {
        yOffset = (neighbour.y <= y ? 15 : -15) * scaleFactor;
      }
    }

    // update current coordinates with the offset
    const renderX = x;
    const renderY = y + yOffset;
    drawnPositions.push({ x: renderX, y: renderY });

    // add the label
    const fontSize = 2 * scaleFactor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `${fontSize}rem sans-serif`;
    const m = ctx.measureText(content);

    if (turnLabels.highContrast) {
      const padding = 20 * scaleFactor;
      const textWidth = m.width;
      const textHeight = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
      const rectW = textWidth + padding;
      const rectH = textHeight + padding;
      const rectX = renderX - rectW / 2;
      const rectY = renderY - rectH / 2;
      const radius = Math.min(20 * scaleFactor, rectW / 2, rectH / 2);
      ctx.beginPath();
      ctx.roundRect(rectX, rectY, rectW, rectH, radius);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
      ctx.fill();
    }

    ctx.fillStyle = 'white';
    // visual offset
    const visualOffset =
      (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2;
    ctx.fillText(content, renderX, renderY + visualOffset);
  });
};

/** Pit-road cars first, then lower positions, with the player drawn last. */
export const compareDriverDrawOrder = (
  a: PositionedTrackDriver,
  b: PositionedTrackDriver,
  carIdxIsOnPitRoad?: readonly boolean[]
) => {
  const safePosition = (position: number | undefined) =>
    position !== undefined && isFinite(position) ? position : 0;
  const aOnPit = !!carIdxIsOnPitRoad?.[a.driver.CarIdx];
  const bOnPit = !!carIdxIsOnPitRoad?.[b.driver.CarIdx];
  if (aOnPit !== bOnPit) return aOnPit ? -1 : 1;
  if (a.isPlayer !== b.isPlayer) {
    return Number(a.isPlayer) - Number(b.isPlayer);
  }
  return safePosition(b.sessionPosition) - safePosition(a.sessionPosition);
};

const OFF_TRACK_STROKE_WIDTH = 10;
const LEADER_STROKE_WIDTH = 4;

export const drawDrivers = (
  ctx: CanvasRenderingContext2D,
  positionedDriverData:
    PositionedTrackDriver[] | Record<number, PositionedTrackDriver>,
  driverColors: Record<number, { fill: string; text: string }>,
  invertLeaderColor: boolean,
  driversOffTrack: boolean[],
  driverCircleSize: number,
  playerCircleSize: number,
  trackmapFontSize: number,
  showCarNumbers: boolean,
  displayMode: 'carNumber' | 'sessionPosition' | 'livePosition' = 'carNumber',
  driverLivePositions: Record<number, number>,
  carIdxIsOnPitRoad?: readonly boolean[],
  hidePlayer?: boolean,
  statusByCarIdx?: MapDriverStatusByCarIdx
) => {
  // Arrays are pre-sorted by the RAF caller to avoid per-frame allocations.
  const positionedDrivers = Array.isArray(positionedDriverData)
    ? positionedDriverData
    : Object.values(positionedDriverData).sort((a, b) =>
        compareDriverDrawOrder(a, b, carIdxIsOnPitRoad)
      );
  positionedDrivers.forEach((entry) => {
    const { driver, position, isPlayer, sessionPosition } = entry;
    const color = driverColors[driver.CarIdx];
    if (!color) return;

    const status = statusByCarIdx?.[driver.CarIdx];
    const offTrack = !!driversOffTrack[driver.CarIdx];
    const circleRadius = isPlayer ? playerCircleSize : driverCircleSize;
    if (isPlayer && hidePlayer) {
      if (status) {
        // Leave the status stroke outside the custom image drawn over the car.
        drawDriverStatusRing(
          ctx,
          position,
          circleRadius + OFF_TRACK_STROKE_WIDTH / 2,
          status,
          offTrack
        );
      }
      return;
    }

    const fontSize = circleRadius * (trackmapFontSize / 100);
    const originalColor = color.fill;
    let fillColor = color.fill;
    let textColor = color.text;
    const livePosition = driverLivePositions[driver.CarIdx] ?? sessionPosition;

    // highlight leader?
    if (!isPlayer && invertLeaderColor && livePosition === 1) {
      fillColor = 'white';
      textColor = originalColor;
    }

    // on pit road?
    const onPitRoad = !!carIdxIsOnPitRoad?.[driver.CarIdx];
    // Keep the player identifiable among multiple P markers in the lane.
    if (onPitRoad && !(isPlayer && entry.onPitRoadPath)) {
      fillColor = '#999999';
      textColor = 'white';
    }

    ctx.fillStyle = fillColor;
    ctx.beginPath();
    ctx.arc(position.x, position.y, circleRadius, 0, 2 * Math.PI);
    ctx.fill();

    if (status) {
      drawDriverStatusRing(ctx, position, circleRadius, status, offTrack);
    } else if (offTrack) {
      ctx.strokeStyle = getColor('yellow', 400);
      ctx.lineWidth = OFF_TRACK_STROKE_WIDTH;
      ctx.stroke();
    } else if (
      !isPlayer &&
      !onPitRoad &&
      invertLeaderColor &&
      livePosition === 1
    ) {
      ctx.strokeStyle = originalColor;
      ctx.lineWidth = LEADER_STROKE_WIDTH;
      ctx.stroke();
    }

    if (showCarNumbers) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = textColor;
      ctx.font = `${fontSize}px sans-serif`;
      const displayText = onPitRoad
        ? 'P'
        : displayMode === 'livePosition'
          ? livePosition && livePosition > 0
            ? livePosition.toString()
            : ''
          : displayMode === 'sessionPosition'
            ? sessionPosition && sessionPosition > 0
              ? sessionPosition.toString()
              : ''
            : driver.CarNumber;
      if (displayText) {
        const cache = entry.textMetricsCache;
        let visualOffset: number;
        if (cache) {
          visualOffset = getCachedTextVisualOffset(ctx, displayText, cache);
        } else {
          const metrics = ctx.measureText(displayText);
          visualOffset =
            (metrics.actualBoundingBoxAscent -
              metrics.actualBoundingBoxDescent) /
            2;
        }
        ctx.fillText(displayText, position.x, position.y + visualOffset);
      }
    }
  });
};

export type PositionedTrackDriver = TrackDriver & {
  position: { x: number; y: number };
  onPitRoadPath?: boolean;
  sessionPosition?: number;
  textMetricsCache?: TextMetricsCache;
};

const drawDriverStatusRing = (
  ctx: CanvasRenderingContext2D,
  { x, y }: PositionedTrackDriver['position'],
  radius: number,
  status: MapDriverStatus,
  offTrack: boolean
) => {
  ctx.lineWidth = OFF_TRACK_STROKE_WIDTH;
  if (offTrack) {
    ctx.strokeStyle = getColor('yellow', 400);
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI);
    ctx.stroke();
  }

  ctx.beginPath();
  if (status === 'slowdown') {
    // Leave the lower half solid on an off-track car.
    for (let quadrant = offTrack ? 2 : 0; quadrant < 4; quadrant++) {
      const start = (quadrant * Math.PI) / 2;
      ctx.moveTo(x + Math.cos(start) * radius, y + Math.sin(start) * radius);
      ctx.arc(x, y, radius, start, start + Math.PI / 3);
    }
  } else {
    ctx.arc(x, y, radius, offTrack ? Math.PI : 0, 2 * Math.PI);
  }

  if (status === 'penalty') {
    // Edge the same black stroke to keep it visible over dark surfaces.
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = OFF_TRACK_STROKE_WIDTH + 4;
    ctx.stroke();
    ctx.lineWidth = OFF_TRACK_STROKE_WIDTH;
  }
  ctx.strokeStyle =
    status === 'repair'
      ? '#fb923c'
      : status === 'penalty'
        ? '#000000'
        : '#facc15';
  ctx.stroke();
};

// ---------------------------------------------------------------------------
// Sector dividers
// ---------------------------------------------------------------------------

/**
 * Draw short perpendicular tick marks at each sector boundary on the track.
 * Skips sector 0 (that boundary is the S/F line, already drawn separately).
 */
export const drawSectorDividers = (
  ctx: CanvasRenderingContext2D,
  trackPathPoints: { x: number; y: number }[],
  totalLength: number,
  intersectionLength: number,
  direction: 'clockwise' | 'anticlockwise',
  sectors: Sector[],
  trackLineWidth: number
) => {
  if (trackPathPoints.length < 2 || sectors.length === 0) return;

  const n = trackPathPoints.length;

  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.lineWidth = trackLineWidth * 0.6;
  ctx.lineCap = 'square';

  for (const sector of sectors) {
    // Skip sector 0 — the S/F line is already rendered separately
    if (sector.SectorStartPct === 0) continue;

    const floatIdx = progressToFloatIndex(
      sector.SectorStartPct,
      trackPathPoints,
      totalLength,
      intersectionLength,
      direction
    );

    // Interpolated point on the track path at this boundary
    const idxFloor = Math.floor(floatIdx);
    const t = floatIdx - idxFloor;
    const p0 = trackPathPoints[idxFloor];
    const p1 = trackPathPoints[Math.min(idxFloor + 1, n - 1)];
    const x = p0.x + (p1.x - p0.x) * t;
    const y = p0.y + (p1.y - p0.y) * t;

    // Tangent direction from surrounding points
    const prevIdx = Math.max(0, idxFloor - 1);
    const nextIdx = Math.min(n - 1, idxFloor + 2);
    const prev = trackPathPoints[prevIdx];
    const next = trackPathPoints[nextIdx];
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const len = Math.sqrt(dx * dx + dy * dy);
    if (len === 0) continue;

    // Perpendicular to the tangent
    const px = -dy / len;
    const py = dx / len;

    const halfLen = trackLineWidth * 1.2;
    ctx.beginPath();
    ctx.moveTo(x - px * halfLen, y - py * halfLen);
    ctx.lineTo(x + px * halfLen, y + py * halfLen);
    ctx.stroke();
  }

  ctx.restore();
};

// ---------------------------------------------------------------------------
// Sector color map
// ---------------------------------------------------------------------------

const SECTOR_COLOR_HEX: Record<SectorColor | 'current', string | null> = {
  purple: '#a855f7',
  green: '#22c55e',
  yellow: '#eab308',
  red: '#ef4444',
  default: null, // falls back to base track color
  current: '#6b7280', // gray-500 — sector currently being driven
};

/**
 * Convert a lap-distance fraction (0–1 from S/F) to a float index into
 * trackPathPoints, applying the same offset/direction math used for drivers.
 */
function progressToFloatIndex(
  progress: number,
  trackPathPoints: { x: number; y: number }[],
  totalLength: number,
  intersectionLength: number,
  direction: 'clockwise' | 'anticlockwise'
): number {
  const adjustedLength = (totalLength * progress) % totalLength;
  const length =
    direction === 'anticlockwise'
      ? (intersectionLength + adjustedLength) % totalLength
      : (intersectionLength - adjustedLength + totalLength) % totalLength;
  return (length / totalLength) * (trackPathPoints.length - 1);
}

/**
 * Draw per-sector colored segments over the base track line.
 * Each sector uses a stroke width slightly wider than the track line so the
 * color is visible on top of the outline.
 *
 * Only draws sectors whose color is not 'default'.
 */
export const drawSectorColors = (
  ctx: CanvasRenderingContext2D,
  trackPathPoints: { x: number; y: number }[],
  totalLength: number,
  intersectionLength: number,
  direction: 'clockwise' | 'anticlockwise',
  sectors: Sector[],
  sectorColors: SectorColor[],
  trackLineWidth: number,
  currentSectorIdx?: number
) => {
  if (trackPathPoints.length < 2 || sectors.length === 0) return;

  const n = trackPathPoints.length;

  // Build sector boundary indices (float) in path-point space
  const boundaryIndices = sectors.map((s) =>
    progressToFloatIndex(
      s.SectorStartPct,
      trackPathPoints,
      totalLength,
      intersectionLength,
      direction
    )
  );

  ctx.save();
  ctx.lineWidth = trackLineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (let i = 0; i < sectors.length; i++) {
    const isCurrent = currentSectorIdx !== undefined && i === currentSectorIdx;
    const color = isCurrent ? 'current' : (sectorColors[i] ?? 'default');
    const hex = SECTOR_COLOR_HEX[color];
    if (!hex) continue; // skip 'default' sectors

    const startFloat = boundaryIndices[i];
    // Next sector boundary (wraps around for the last sector)
    const endFloat =
      i + 1 < sectors.length ? boundaryIndices[i + 1] : boundaryIndices[0];

    ctx.strokeStyle = hex;
    ctx.beginPath();

    // Interpolated start point (same formula for both directions)
    const startInt = Math.floor(startFloat);
    const t0 = startFloat - startInt;
    const p0 = trackPathPoints[startInt];
    const p1 = trackPathPoints[Math.min(startInt + 1, n - 1)];
    ctx.moveTo(p0.x + (p1.x - p0.x) * t0, p0.y + (p1.y - p0.y) * t0);

    if (direction !== 'clockwise') {
      // Anticlockwise: race progress maps to increasing path indices.
      // A sector wraps when endFloat < startFloat (last sector crosses the
      // array boundary from n-1 back to 0).
      const wraps = endFloat < startFloat;
      const endInt = wraps ? n - 1 : Math.ceil(endFloat);

      for (let j = startInt + 1; j <= endInt; j++) {
        ctx.lineTo(trackPathPoints[j].x, trackPathPoints[j].y);
      }

      if (wraps) {
        const endIntWrap = Math.ceil(endFloat);
        for (let j = 0; j <= endIntWrap; j++) {
          ctx.lineTo(trackPathPoints[j].x, trackPathPoints[j].y);
        }
      }
    } else {
      // Clockwise: race progress maps to DECREASING path indices.
      // A sector wraps when endFloat > startFloat (it crosses the array
      // boundary from 0 back to n-1).
      const wraps = endFloat > startFloat;
      const endInt = wraps ? 0 : Math.floor(endFloat);

      for (let j = startInt; j >= endInt; j--) {
        ctx.lineTo(trackPathPoints[j].x, trackPathPoints[j].y);
      }

      if (wraps) {
        const endIntWrap = Math.floor(endFloat);
        for (let j = n - 1; j >= endIntWrap; j--) {
          ctx.lineTo(trackPathPoints[j].x, trackPathPoints[j].y);
        }
      }
    }

    ctx.stroke();
  }

  ctx.restore();
};

const PIT_EXIT_BAND_STEPS = 32;
const PIT_EXIT_LABEL = 'PIT';

const wrapLap = (progress: number) => ((progress % 1) + 1) % 1;

export interface PitExitDrawing {
  offsetPct: number;
  nearPct: number;
  farPct: number;
  state: 'ok' | 'calibrating' | 'unreliable';
  trafficUncertain?: boolean;
}

const PIT_EXIT_FADED_ALPHA = 0.6;

export const isPitExitTrafficApproximate = (
  marker: Pick<PitExitDrawing, 'state' | 'trafficUncertain'>
): boolean => marker.trafficUncertain === true || marker.state !== 'ok';

type Project = (progress: number, output: { x: number; y: number }) => void;

/**
 * The likely rejoin range as a shaded stretch of the track, drawn under the
 * cars. Dark on a light track and light on a dark one, so it never reads as a
 * class colour.
 */
export const drawPitExitRange = (
  ctx: CanvasRenderingContext2D,
  marker: PitExitDrawing,
  anchorProgress: number,
  project: Project,
  width: number,
  trackIsDark: boolean,
  scratch: { x: number; y: number }
) => {
  const from = wrapLap(anchorProgress - marker.farPct);
  const span = wrapLap(marker.farPct - marker.nearPct);
  if (span <= 0) return;

  ctx.save();
  ctx.shadowColor = 'transparent';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  let previous = -1;
  for (let step = 0; step <= PIT_EXIT_BAND_STEPS; step++) {
    const progress = wrapLap(from + (span * step) / PIT_EXIT_BAND_STEPS);
    if (step === 0) {
      project(progress, scratch);
      ctx.moveTo(scratch.x, scratch.y);
    } else {
      if (progress < previous) {
        project(1, scratch);
        ctx.lineTo(scratch.x, scratch.y);
        project(0, scratch);
        ctx.moveTo(scratch.x, scratch.y);
      }
      if (progress > 0) {
        project(progress, scratch);
        ctx.lineTo(scratch.x, scratch.y);
      }
    }
    previous = progress;
  }
  ctx.strokeStyle = trackIsDark
    ? 'rgba(255, 255, 255, 0.55)'
    : 'rgba(0, 0, 0, 0.45)';
  ctx.lineWidth = width;
  ctx.stroke();
  ctx.restore();
};

interface AxisRange {
  min: number;
  max: number;
}

interface VisibleArea {
  x: AxisRange;
  y: AxisRange;
}

const spanOf = (values: number[]): AxisRange => ({
  min: Math.min(...values),
  max: Math.max(...values),
});

const visibleArea = (ctx: CanvasRenderingContext2D): VisibleArea | null => {
  const canvas = ctx.canvas;
  if (!canvas?.width || typeof ctx.getTransform !== 'function') return null;
  const inverse = ctx.getTransform().inverse();
  const corners = [
    [0, 0],
    [canvas.width, 0],
    [0, canvas.height],
    [canvas.width, canvas.height],
  ];
  return {
    x: spanOf(
      corners.map(([px, py]) => inverse.a * px + inverse.c * py + inverse.e)
    ),
    y: spanOf(
      corners.map(([px, py]) => inverse.b * px + inverse.d * py + inverse.f)
    ),
  };
};

const keepInside = (
  centre: number,
  size: number,
  range: AxisRange | undefined
): number => {
  if (!range || range.max - range.min < size) return centre;
  return Math.min(range.max - size / 2, Math.max(range.min + size / 2, centre));
};

/**
 * The rejoin point as a white ring with a black edge and a "PIT" tag, drawn
 * over the cars, with the cars either side listed below it. It relies on shape
 * and contrast, not colour, so it stands out from every class colour. Dashed
 * while calibrating; dashed and faded under caution. The car list fades while
 * its gaps are only approximate.
 */
export const drawPitExitMarker = (
  ctx: CanvasRenderingContext2D,
  marker: PitExitDrawing,
  anchorProgress: number,
  project: Project,
  radius: number,
  fontSize: number,
  scratch: { x: number; y: number },
  trafficLines: readonly string[] = []
) => {
  project(wrapLap(anchorProgress - marker.offsetPct), scratch);
  const { x, y } = scratch;
  const dash = marker.state === 'ok' ? [] : [radius * 0.6, radius * 0.35];

  ctx.save();
  ctx.shadowColor = 'transparent';
  ctx.globalAlpha = marker.state === 'unreliable' ? PIT_EXIT_FADED_ALPHA : 1;
  ctx.setLineDash(dash);

  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.strokeStyle = 'black';
  ctx.lineWidth = radius * 0.55;
  ctx.stroke();
  ctx.strokeStyle = 'white';
  ctx.lineWidth = radius * 0.28;
  ctx.stroke();

  ctx.setLineDash([]);
  ctx.font = `bold ${fontSize}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const padX = fontSize * 0.35;
  const height = fontSize * 1.3;
  const width = fontSize * 2.2 + padX * 2;
  const visible = visibleArea(ctx);
  const tagX = keepInside(x, width, visible?.x);
  const tagMiddle = keepInside(
    y - radius - radius * 0.3 - height / 2,
    height,
    visible?.y
  );
  const top = tagMiddle - height / 2;
  ctx.fillStyle = 'black';
  ctx.beginPath();
  ctx.roundRect(tagX - width / 2, top, width, height, height * 0.3);
  ctx.fill();
  ctx.fillStyle = 'white';
  ctx.fillText(PIT_EXIT_LABEL, tagX, tagMiddle);

  if (trafficLines.length > 0) {
    const lineHeight = fontSize * 1.2;
    let widest = 0;
    for (const line of trafficLines) {
      widest = Math.max(widest, ctx.measureText(line).width);
    }
    const boxWidth = widest + padX * 2;
    const boxHeight = lineHeight * trafficLines.length + fontSize * 0.3;
    const boxTop =
      keepInside(
        y + radius + radius * 0.3 + boxHeight / 2,
        boxHeight,
        visible?.y
      ) -
      boxHeight / 2;
    const boxX = keepInside(x, boxWidth, visible?.x);
    if (isPitExitTrafficApproximate(marker)) {
      ctx.globalAlpha = PIT_EXIT_FADED_ALPHA;
    }
    ctx.fillStyle = 'black';
    ctx.beginPath();
    ctx.roundRect(
      boxX - boxWidth / 2,
      boxTop,
      boxWidth,
      boxHeight,
      lineHeight * 0.3
    );
    ctx.fill();
    ctx.fillStyle = 'white';
    trafficLines.forEach((line, index) => {
      ctx.fillText(
        line,
        boxX,
        boxTop + fontSize * 0.15 + lineHeight * (index + 0.5)
      );
    });
  }
  ctx.restore();
};
