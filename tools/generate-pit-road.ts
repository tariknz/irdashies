import { svgPathProperties } from 'svg-path-properties';
import type { TrackDrawing } from '../src/frontend/domain/track/trackDrawing';
import { createLovelyIdLookup } from '../src/frontend/utils/lovelyBundleIds';
import lovely from '../src/frontend/assets/data/tracks-bundle.json';
import {
  applyMatrix,
  extractSegmentsFromPath,
  lineIntersection,
  parseTransformMatrix,
} from './svg-utils';

type PitRoad = NonNullable<TrackDrawing['pitRoad']>;
type Point = Pick<PitRoad[number], 'x' | 'y'>;
interface Dash {
  centre: Point;
  isMerge: boolean;
}
interface Markers {
  trackId: string;
  pitentry?: number;
  pitexit?: number;
}

const bundle: Record<string, Markers> = lovely.tracks;
const lookup = createLovelyIdLookup(bundle);
const MAX_MARKER_DISTANCE = 0.15;
const MAX_DASH_GAP = 120;
const MAX_CONNECTION_DISTANCE = 70;
const MERGE_DISTANCE = 180;
const MARKER_CLEARANCE = 86;
const END_EXTENSION = 24;
const MAX_LANE_FRACTION = 0.9;
const MAX_JOIN_ADJUSTMENT = 145;

const wrap = (value: number) => value - Math.floor(value);
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const mix = (a: Point, b: Point, fraction: number): Point => ({
  x: a.x + (b.x - a.x) * fraction,
  y: a.y + (b.y - a.y) * fraction,
});
const lapDelta = (from: number, to: number) => wrap(to - from + 0.5) - 0.5;

/** Follow the artwork around bends where nearest circuit projections jump. */
function chainDashes<T extends Dash & { progress: number }>(
  points: T[]
): T[] | undefined {
  const graph: number[][] = points.map(() => []);
  const added = new Set([0]);
  // A minimum spanning tree must be a path for this extractor to support it.
  // A branch can be a second pit road, a crossing or unrelated SVG artwork.
  while (added.size < points.length) {
    let from = -1;
    let to = -1;
    let shortest = MAX_DASH_GAP;
    for (const i of added) {
      for (let j = 0; j < points.length; j++) {
        if (added.has(j)) continue;
        const separation = distance(points[i].centre, points[j].centre);
        if (separation < shortest) {
          shortest = separation;
          from = i;
          to = j;
        }
      }
    }
    if (to < 0 || graph[from].length >= 2) return;
    graph[from].push(to);
    graph[to].push(from);
    added.add(to);
  }
  const ordered: T[] = [];
  let at = graph.findIndex((neighbors) => neighbors.length === 1);
  let previous = -1;
  let advance = 0;
  while (at >= 0) {
    const next = graph[at].find((index) => index !== previous) ?? -1;
    if (next >= 0)
      advance += lapDelta(points[at].progress, points[next].progress);
    ordered.push(points[at]);
    previous = at;
    at = next;
  }
  return advance < 0 ? ordered.reverse() : ordered;
}

const groupKind = (id: string) => {
  const name = id.toLowerCase().replace(/[ _-]/g, '').replace(/\d+$/, '');
  if (name.startsWith('pitroad')) return 'pitroad';
  if (name.startsWith('mergeline')) return 'mergeline';
};

function perimeterCentre(
  data: string
): { length: number; centre: Point } | undefined {
  const shape = new svgPathProperties(data);
  let length = shape.getTotalLength();
  if (Number.isFinite(length) && length > 0) {
    const samples = Array.from({ length: 64 }, (_, i) =>
      shape.getPointAtLength((length * (i + 0.5)) / 64)
    ).filter(({ x, y }) => Number.isFinite(x) && Number.isFinite(y));
    if (samples.length >= 48) {
      return {
        length,
        centre: {
          x: samples.reduce((sum, point) => sum + point.x, 0) / samples.length,
          y: samples.reduce((sum, point) => sum + point.y, 0) / samples.length,
        },
      };
    }
  }
  // Rounded coordinates sometimes give an arc a chord longer than its
  // diameter. Approximate the perimeter with the same fallback as start/finish.
  length = 0;
  let x = 0;
  let y = 0;
  for (const segment of extractSegmentsFromPath(data)) {
    const { x1, x2, y1, y2 } = segment;
    const span = Math.hypot(x2 - x1, y2 - y1);
    length += span;
    x += ((x1 + x2) / 2) * span;
    y += ((y1 + y2) / 2) * span;
  }
  if (Number.isFinite(length) && length > 0)
    return { length, centre: { x: x / length, y: y / length } };
}

function splitOutlines(data: string): string[] | undefined {
  const outlines: string[] = [];
  let current: Point = { x: 0, y: 0 };
  for (let outline of data.trim().split(/(?=[Mm])/)) {
    if (outline.startsWith('m')) {
      const coordinates = outline
        .slice(1)
        .match(
          /^\s*([-+]?(?:\d*\.\d+|\d+\.?)(?:e[-+]?\d+)?)[\s,]*([-+]?(?:\d*\.\d+|\d+\.?)(?:e[-+]?\d+)?)(.*)$/is
        );
      if (!coordinates) return;
      const remaining = coordinates[3].trim().replace(/^,\s*/, '');
      const tail = /^[+.\d-]/.test(remaining) ? `l${remaining}` : remaining;
      outline = `M${current.x + Number(coordinates[1])},${current.y + Number(coordinates[2])}${tail}`;
    }
    const end = extractSegmentsFromPath(outline).at(-1);
    if (end) current = { x: end.x2, y: end.y2 };
    outlines.push(outline);
  }
  return outlines;
}

function readDashes(svg: SVGSVGElement): Dash[] | undefined {
  const shapes = [
    ...svg.querySelectorAll('path, rect, polygon, polyline, line'),
  ].filter((shape) => !shape.closest('defs, clipPath, mask, symbol'));
  const laneGroups = [...svg.querySelectorAll('g[id]')].filter((group) =>
    groupKind(group.id)
  );
  const laneLayer = (shape: Element) =>
    laneGroups.find((group) => group.contains(shape));
  const kind = (shape: Element) =>
    groupKind(shape.id) ?? groupKind(laneLayer(shape)?.id ?? '');
  const named = shapes.filter(kind);
  // Some older SVG layers contain dashes at the root and have no named groups.
  // Only take those when the SVG itself identifies the layer as pit road.
  const isPitLayer = /pit.?road/i.test(
    `${svg.id} ${svg.querySelector('title')?.textContent ?? ''}`
  );
  const strokeDashed = (shape: Element) =>
    Boolean(
      shape.hasAttribute('stroke-dasharray') ||
      /(?:^|;)\s*stroke-dasharray:\s*\d/.test(shape.getAttribute('style') ?? '')
    );
  const candidates = shapes.filter(
    (shape) =>
      !/joker/i.test(shape.closest('g[id]')?.id ?? '') &&
      (named.includes(shape) ||
        (isPitLayer &&
          (strokeDashed(shape) || (!named.length && !shape.closest('g[id]')))))
  );
  const dashes: Dash[] = [];
  const addDash = (shape: Element, centre: Point, isMerge: boolean) => {
    for (
      let element: Element | null = shape;
      element;
      element = element.parentElement
    ) {
      const transform = element.getAttribute('transform');
      if (transform) {
        if (
          !/^(?:(?:matrix|translate|scale|rotate)\([^)]*\)[\s,]*)+$/.test(
            transform.trim()
          )
        )
          return false;
        centre = applyMatrix(
          parseTransformMatrix(transform),
          centre.x,
          centre.y
        );
      }
      if (element === svg) break;
    }
    if (!Number.isFinite(centre.x) || !Number.isFinite(centre.y)) return false;
    dashes.push({ centre, isMerge });
    return true;
  };
  for (const shape of candidates) {
    const isMerge = kind(shape) === 'mergeline';
    const number = (key: string) => Number(shape.getAttribute(key));
    let data: string;
    switch (shape.tagName) {
      case 'path':
        data = shape.getAttribute('d') ?? '';
        break;
      case 'rect': {
        const x = number('x'),
          y = number('y');
        data = `M${x},${y}h${number('width')}v${number('height')}H${x}Z`;
        break;
      }
      case 'line':
        data = `M${number('x1')},${number('y1')}L${number('x2')},${number('y2')}`;
        break;
      default:
        data = `M${shape.getAttribute('points') ?? ''}${shape.tagName === 'polygon' ? 'Z' : ''}`;
    }
    const outlines = splitOutlines(data);
    if (!outlines) return;
    for (const outline of outlines) {
      // Newer SVGs use a continuous stroked path with a dash style. Its
      // centreline is already present and only needs sampling.
      if (strokeDashed(shape)) {
        let path: InstanceType<typeof svgPathProperties>;
        try {
          path = new svgPathProperties(outline);
        } catch {
          return;
        }
        const length = path.getTotalLength();
        if (!(length > 0 && length < 6000)) return;
        const count = Math.ceil(length / 40);
        for (let i = 0; i < count; i++) {
          const point = path.getPointAtLength((length * (i + 0.5)) / count);
          if (!addDash(shape, point, isMerge)) return;
        }
        continue;
      }
      let geometry: ReturnType<typeof perimeterCentre>;
      try {
        geometry = perimeterCentre(outline);
      } catch {
        return;
      }
      if (!geometry || geometry.length < 8) continue;
      if (geometry.length > 260) return;
      if (
        isMerge &&
        shape.tagName === 'rect' &&
        candidates.some(
          (element) =>
            laneLayer(element) === laneLayer(shape) && strokeDashed(element)
        )
      )
        continue; // Painted end-of-merge cap on a stroked path.
      if (!addDash(shape, geometry.centre, isMerge)) return;
    }
  }
  return dashes.length >= 3 ? dashes : undefined;
}

/** Reconstruct a single lane from ordered, separate dashes in the pit-road layer. */
export function generatePitRoad(
  svg: SVGSVGElement,
  drawing: TrackDrawing,
  entry?: number,
  exit?: number,
  onSkip?: (reason: string) => void
): PitRoad | undefined {
  const skip = (reason: string) => {
    onSkip?.(reason);
    return undefined;
  };
  const anchored =
    entry !== undefined &&
    exit !== undefined &&
    entry >= 0 &&
    entry <= 1 &&
    exit >= 0 &&
    exit <= 1 &&
    wrap(entry) !== wrap(exit);
  const { trackPathPoints: circuit, totalLength } = drawing.active ?? {};
  const { direction, point } = drawing.startFinish ?? {};
  if (
    !circuit ||
    circuit.length < 3 ||
    !totalLength ||
    !direction ||
    point?.length === undefined
  )
    return skip('Missing circuit or start/finish');

  // Account for both SVG direction and a lane that crosses start/finish.
  const directionSign = direction === 'clockwise' ? -1 : 1;
  const startIndex = point.length / totalLength;
  const lapEnd = anchored ? entry + wrap(exit - entry) : undefined;
  const searchStart = anchored ? entry - MAX_MARKER_DISTANCE : 0;
  const searchEnd = lapEnd === undefined ? 1 : lapEnd + MAX_MARKER_DISTANCE;
  const atProgress = (progress: number) => {
    const index =
      wrap(startIndex + directionSign * progress) * (circuit.length - 1);
    return mix(
      circuit[Math.floor(index)],
      circuit[Math.ceil(index)],
      index % 1
    );
  };
  const unwrapped = (pathIndex: number) =>
    searchStart +
    wrap(
      directionSign * (pathIndex / (circuit.length - 1) - startIndex) -
        searchStart
    );

  const project = (centre: Point, lower = searchStart, upper = searchEnd) => {
    let best: { point: Point; progress: number; distance: number } | undefined;
    for (let i = 0; i < circuit.length - 1; i++) {
      const a = circuit[i];
      const b = circuit[i + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const lengthSquared = dx * dx + dy * dy;
      if (!lengthSquared) continue;
      const along =
        ((centre.x - a.x) * dx + (centre.y - a.y) * dy) / lengthSquared;
      const fraction = Math.max(0, Math.min(along, 1));
      let progress = unwrapped(i + fraction);
      // Allow the bounds to straddle start/finish in either direction.
      progress += Math.round((lower + upper) / 2 - progress);
      if (progress < lower || progress > upper) continue;
      const point = mix(a, b, fraction);
      const separation = distance(point, centre);
      if (!best || separation < best.distance)
        best = { point, progress, distance: separation };
    }
    return best;
  };

  const artwork = readDashes(svg);
  if (!artwork) return skip('Unsupported pit-road artwork');
  let dashes = artwork
    .flatMap((dash) => {
      const projection = project(dash.centre);
      return projection ? [{ ...dash, ...projection }] : [];
    })
    .sort((a, b) => a.progress - b.progress);
  if (dashes.length !== artwork.length) return skip('Could not project dashes');
  if (!anchored) {
    // Find the part of the lap containing the dashes even if the lane crosses
    // start/finish. A gap-free layout that covers most of the lap is ambiguous.
    let largestGap =
      dashes[0].progress + 1 - dashes[dashes.length - 1].progress;
    let first = 0;
    for (let i = 1; i < dashes.length; i++) {
      const gap = dashes[i].progress - dashes[i - 1].progress;
      if (gap > largestGap) {
        largestGap = gap;
        first = i;
      }
    }
    if (first) {
      const tail = dashes.splice(0, first);
      for (const dash of tail)
        dashes.push({ ...dash, progress: dash.progress + 1 });
    }
  }
  const orderedByProgress = dashes.every((dash, index) => {
    if (index === 0) return true;
    const prior = dashes[index - 1];
    const gap = distance(prior.centre, dash.centre);
    const step = (dash.progress - prior.progress) * totalLength;
    return gap <= MAX_DASH_GAP && step >= gap / 4 && step <= gap * 4;
  });
  if (!orderedByProgress) {
    const ordered = chainDashes(dashes);
    if (!ordered) return skip('Discontinuous dash sequence');
    const first = ordered[0].progress;
    const span = wrap(ordered[ordered.length - 1].progress - first);
    const lengths = [0];
    for (let i = 1; i < ordered.length; i++)
      lengths.push(
        lengths[i - 1] + distance(ordered[i - 1].centre, ordered[i].centre)
      );
    const length = lengths[lengths.length - 1];
    if (
      span > MAX_LANE_FRACTION ||
      length < 50 ||
      span * totalLength < length / 3 ||
      span * totalLength > length * 3
    )
      return skip('Ambiguous pit-road bounds');
    const estimate = (index: number) =>
      first + (span * lengths[index]) / length;
    const fitted = ordered.map((dash, index) => {
      if (index === 0) return dash;
      if (index === ordered.length - 1)
        return { ...dash, progress: first + span };
      const guess = estimate(index);
      const min = (guess * 2 + estimate(index - 1)) / 3;
      const max = (guess * 2 + estimate(index + 1)) / 3;
      const matched = project(dash.centre, min, max);
      const point = matched?.point ?? atProgress(guess);
      return {
        ...dash,
        progress: matched?.progress ?? guess,
        point,
        distance: distance(dash.centre, point),
      };
    });
    if (fitted.some((dash) => dash.distance > 180))
      return skip('Dash too far from expected circuit position');
    dashes = fitted;
  }

  const first = dashes[0];
  const last = dashes[dashes.length - 1];
  const lastPitDash = dashes.findLast((dash) => !dash.isMerge);
  if (
    !lastPitDash ||
    first.isMerge ||
    first.distance > MAX_CONNECTION_DISTANCE ||
    last.distance > MAX_CONNECTION_DISTANCE
  )
    return skip('Pit-road ends are too far from the circuit');
  // Continue a short distance past the end dashes to meet the circuit.
  const inferredBegin =
    first.progress -
    Math.max(END_EXTENSION, first.distance * 0.55) / totalLength;
  const inferredEnd =
    last.progress + Math.max(END_EXTENSION, last.distance * 0.55) / totalLength;
  const begin = anchored ? Math.min(inferredBegin, entry) : inferredBegin;
  const end =
    lapEnd === undefined ? inferredEnd : Math.max(inferredEnd, lapEnd);
  if (
    end - begin > MAX_LANE_FRACTION ||
    (anchored && (begin < searchStart || end > searchEnd)) ||
    (inferredBegin - begin) * totalLength > MAX_DASH_GAP ||
    (end - inferredEnd) * totalLength > MAX_DASH_GAP
  )
    return skip('Ambiguous pit-road bounds');

  const widenUntil =
    lastPitDash === last
      ? end
      : Math.min(end, lastPitDash.progress + MERGE_DISTANCE / totalLength);
  const separations = dashes
    .filter((dash) => !dash.isMerge)
    .map((dash) => dash.distance)
    .sort((a, b) => a - b);
  const typicalSeparation = separations[Math.floor(separations.length / 2)];
  const extraClearance = Math.max(
    0,
    Math.min(65, MARKER_CLEARANCE - typicalSeparation)
  );
  const buildRoad = (clearance: number) => {
    const anchors = [
      { progress: begin, ...atProgress(begin) },
      ...dashes.map(({ centre, progress, point }, index) => {
        // The artwork offsets can be narrower than the markers at race-map
        // scale. Add clearance on pit road. Taper back to the original geometry
        // through the merge to preserve sharp exit bends.
        const fromJoin =
          Math.min(progress - begin, widenUntil - progress) * totalLength;
        const t = Math.max(0, Math.min(1, fromJoin / MERGE_DISTANCE));
        const previous = dashes[Math.max(index - 1, 0)].centre;
        const next = dashes[Math.min(index + 1, dashes.length - 1)].centre;
        const normalX = previous.y - next.y;
        const normalY = next.x - previous.x;
        const signedSeparation =
          normalX * (centre.x - point.x) + normalY * (centre.y - point.y);
        const offset =
          (clearance * Math.sign(signedSeparation) * t * t * (3 - 2 * t)) /
          (Math.hypot(normalX, normalY) || 1);
        return {
          progress,
          x: centre.x + normalX * offset,
          y: centre.y + normalY * offset,
        };
      }),
      { progress: end, ...atProgress(end) },
    ];
    // Cut each corner slightly so the cars follow the same rounded corners that
    // the map draws. Preserve the exact connections and monotonic lap progress.
    const road: PitRoad[number][] = [anchors[0]];
    for (let i = 0; i < anchors.length - 1; i++) {
      const a = anchors[i];
      const b = anchors[i + 1];
      for (const fraction of [0.2, 0.8]) {
        road.push({
          ...mix(a, b, fraction),
          progress: a.progress + (b.progress - a.progress) * fraction,
        });
      }
    }
    road.push(anchors[anchors.length - 1]);
    return road;
  };

  const checkRoad = (road: PitRoad): PitRoad | undefined => {
    let first = { index: 0, point: road[0] };
    let last = { index: road.length - 1, point: road[road.length - 1] };
    // The first or last dashes sometimes extend across the circuit. Use the
    // actual intersection as the join when it matches the local lap progress.
    const joinRange = Math.min(
      MAX_JOIN_ADJUSTMENT / totalLength,
      (end - begin) / 4
    );
    for (let i = 1; i < road.length; i++) {
      const a = road[i - 1];
      const b = road[i];
      for (let j = 1; j < circuit.length; j++) {
        const hit = lineIntersection(a, b, circuit[j - 1], circuit[j]);
        if (
          !hit ||
          distance(hit, road[0]) < 0.01 ||
          distance(hit, road[road.length - 1]) < 0.01
        )
          continue;
        const estimated =
          a.progress +
          ((b.progress - a.progress) * distance(a, hit)) / distance(a, b);
        let progress = unwrapped(
          j -
            1 +
            distance(circuit[j - 1], hit) / distance(circuit[j - 1], circuit[j])
        );
        progress += Math.round(estimated - progress);
        if (Math.abs(progress - estimated) * totalLength > END_EXTENSION)
          return skip('Pit road crosses another part of the circuit');
        if (
          estimated < begin + joinRange &&
          estimated < (entry ?? Infinity) + END_EXTENSION / totalLength
        ) {
          if (i >= first.index && progress < b.progress)
            first = { index: i, point: { ...hit, progress } };
          else return skip('Ambiguous pit entry');
        } else if (
          estimated > end - joinRange &&
          estimated > (lapEnd ?? -Infinity) - END_EXTENSION / totalLength
        ) {
          if (i - 1 <= last.index && progress > a.progress)
            last = { index: i - 1, point: { ...hit, progress } };
          else if (i <= last.index) return skip('Ambiguous pit exit');
        } else return skip('Pit road crosses the circuit');
      }
    }
    const clipped = [
      first.point,
      ...road.slice(
        Math.max(1, first.index),
        Math.min(last.index + 1, road.length - 1)
      ),
      last.point,
    ];
    const lap = Math.floor(clipped[0].progress);
    const rounded = clipped.map(({ x, y, progress }) => ({
      x: Number(x.toFixed(2)),
      y: Number(y.toFixed(2)),
      progress: Number((progress - lap).toFixed(6)),
    }));
    for (let i = 1; i < rounded.length; i++) {
      const a = rounded[i - 1];
      const b = rounded[i];
      const step = (b.progress - a.progress) * totalLength;
      const gap = distance(a, b);
      if (step <= 0 || gap < step / 6 || gap > step * 5)
        return skip('Implausible speed along pit road');
      for (let j = 1; j < i - 1; j++) {
        if (lineIntersection(a, b, rounded[j - 1], rounded[j]))
          return skip('Pit road crosses itself');
      }
    }
    return rounded;
  };
  return (
    checkRoad(buildRoad(extraClearance)) ??
    (extraClearance > 0
      ? (checkRoad(buildRoad(extraClearance / 2)) ?? checkRoad(buildRoad(0)))
      : undefined)
  );
}

export function generateTrackPitRoad(
  trackName: string | undefined,
  svg: SVGSVGElement,
  drawing: TrackDrawing,
  onSkip?: (reason: string) => void
): PitRoad | undefined {
  const id = trackName && lookup(trackName.replaceAll('\\', ' '));
  const markers = id ? bundle[id] : undefined;
  if (markers?.pitentry !== undefined && markers.pitexit !== undefined) {
    const anchored = generatePitRoad(
      svg,
      drawing,
      markers.pitentry,
      markers.pitexit
    );
    if (anchored) return anchored;
  }
  // Entry/exit percentages refer to the pit speed lines and can disagree with
  // the fork/merge depicted in the artwork. Try the geometry alone if needed.
  return generatePitRoad(svg, drawing, undefined, undefined, onSkip);
}
