import { useCanvasCleanup } from '@irdashies/domain/canvas/useCanvasCleanup';
import { RadarRingsLayer } from '../radarDrawRings';
import { useNativeWindowVisibility } from '@irdashies/context';
import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useLanguage, useT } from '@irdashies/i18n';
import { perfMetrics } from '@irdashies/utils/perfMetrics';
import { advanceFrameDeadline } from '@irdashies/utils/frameDeadline';
import { useWidgetScale } from '@irdashies/domain/widgetPresentation/WidgetScale';
import type { TrackGeometry } from '@irdashies/domain/track';
import {
  drawRadar,
  hazardWanted,
  type RadarDrawCar,
  type RadarDrawHazard,
  type RadarDrawFollow,
  type RadarStyle,
} from '../radarDraw';
import { cornerInside, DiveTracker, type DiveHint } from '../radarHints';
import { advanceMapFrame } from '../radarProjection';
import { extrapolatedDist } from '../radarModel';
import { radarText } from '../radarText';
import type { RadarHazard } from '@irdashies/types';

export interface RadarFrameCar {
  carIdx: number;
  dist: number;
  relativeSpeed: number;
  lane: number;
  lateralM?: number;
  headingRad?: number;
  offTrack: boolean;
  onPitRoad?: boolean;
}

/** One snapshot's worth of positions; extrapolated until the next arrives. */
export interface RadarFrame {
  playerPct: number;
  playerSpeed: number;
  trackLength: number;
  cars: readonly RadarFrameCar[];
  /** The car to line up behind while pacing, if any. */
  follow?: { carIdx: number; dist: number; isPaceCar: boolean } | null;
  /** Brake pedal 0..1 while we drive, null when unknown. */
  focusBrake?: number | null;
  /** No dive warnings: caution, formation, pit road. */
  quiet?: boolean;
  /** Cars in trouble ahead, nearest first, possibly far past the range. */
  hazards?: readonly RadarHazard[];
  /** The pole side the player just flipped to, shown for a few seconds. */
  poleSideNotice?: 'left' | 'right' | null;
  /** Middle of the road from our car, in lanes, positive to the right. */
  roadLane?: number;
  mapFrame?: readonly number[] | null;
  roadEdges?: readonly number[] | null;
}

export interface RadarDiveOptions {
  enabled: boolean;
  minClosingKmh: number;
  warnSeconds: number;
  /** Take the inside of the corner ahead as the side a car will dive to. */
  cornerSide: boolean;
}

const NO_DIVES: RadarDiveOptions = {
  enabled: false,
  minClosingKmh: 15,
  warnSeconds: 1.2,
  cornerSide: false,
};

/** Metres ahead the corner we are braking for is looked for. */
const CORNER_AHEAD_M = 50;

export interface RadarCarAppearance {
  fill: string;
  textColor: string;
  label: string;
  /** Body size in metres. */
  length: number;
  width: number;
}

export interface RadarDisplayProps {
  frame: RadarFrame;
  appearance: ReadonlyMap<number, RadarCarAppearance>;
  geometry: TrackGeometry | null;
  style: RadarStyle;
  /** Paused while the widget is hidden, so a hidden radar costs nothing. */
  active?: boolean;
  /**
   * Snapshots arrive at 25 Hz; never extrapolate further than a few missed.
   */
  extrapolationS?: number;
  /** Gap between lane centres beyond the car's own width, in metres. */
  laneGapM?: number;
  dive?: RadarDiveOptions;
}

/** Longest pause between paints still counted as driving, for the dashes. */
const MAX_PAINT_GAP_S = 0.1;
/** How fast the road follows its lane, per second. */
const ROAD_EASE_PER_S = 8;

const FALLBACK_APPEARANCE: RadarCarAppearance = {
  fill: '#94a3b8',
  textColor: '#0f172a',
  label: '',
  length: 4.5,
  width: 1.9,
};

/** Canvas radar of surrounding cars, painted on rAF from the latest frame ref. */
export const RadarDisplay = memo(
  ({
    frame,
    appearance,
    geometry,
    style,
    active = true,
    extrapolationS = 0.15,
    laneGapM = 0.7,
    dive = NO_DIVES,
  }: RadarDisplayProps) => {
    const t = useT('widgets/radar');
    const language = useLanguage();
    const text = useMemo(() => radarText(t, language), [t, language]);
    const widgetScale = useWidgetScale();
    const nativeVisible = useNativeWindowVisibility();
    const containerRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    useCanvasCleanup(canvasRef);
    const [size, setSize] = useState(0);

    const latest = useRef({
      frame,
      appearance,
      geometry,
      style,
      text,
      extrapolationS,
      laneGapM,
      dive,
      at: 0,
    });
    useLayoutEffect(() => {
      latest.current = {
        frame,
        appearance,
        geometry,
        style,
        text,
        extrapolationS,
        laneGapM,
        dive,
        at: performance.now(),
      };
    }, [
      frame,
      appearance,
      geometry,
      style,
      text,
      extrapolationS,
      laneGapM,
      dive,
    ]);

    useLayoutEffect(() => {
      const container = containerRef.current;
      if (!container) return;
      const observer = new ResizeObserver(([entry]) => {
        const { width, height } = entry.contentRect;
        setSize(Math.floor(Math.min(width, height)));
      });
      observer.observe(container);
      return () => observer.disconnect();
    }, []);

    useEffect(() => {
      if (!nativeVisible) return;
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (!canvas || !ctx || size <= 0) return;
      const ratio = (window.devicePixelRatio || 1) * widgetScale;
      canvas.width = Math.round(size * ratio);
      canvas.height = Math.round(size * ratio);

      const ringsLayer = new RadarRingsLayer(ratio);
      const cars: RadarDrawCar[] = [];
      const follow: RadarDrawFollow = { carIdx: null, dist: 0, label: '' };
      const dives = new DiveTracker();
      const diveCars: RadarDrawCar[] = [];
      const hazards: RadarDrawHazard[] = [];
      // Reused between paints, like the cars, to spare the collector.
      const cachedHazards: RadarDrawHazard[] = [];
      let handle = 0;
      // Our own odometer: lap distance jumps at the line, this never does.
      let travelled = 0;
      // The road eases to its lane instead of jumping when a formation ends.
      let roadLane = latest.current.frame.roadLane ?? 0;
      let lastPaint = performance.now();
      const advancedMapFrame: number[] = [];
      let frameMs: number | undefined;
      const drawFrame = () => {
        const started = performance.now();
        const current = latest.current;
        const { frame: snap, style: look } = current;
        const elapsed = Math.min(
          Math.max((started - current.at) / 1000, 0),
          current.extrapolationS
        );
        const sincePaint = Math.min(
          (started - lastPaint) / 1000,
          MAX_PAINT_GAP_S
        );
        lastPaint = started;
        travelled += snap.playerSpeed * sincePaint;
        roadLane +=
          ((snap.roadLane ?? 0) - roadLane) *
          Math.min(sincePaint * ROAD_EASE_PER_S, 1);
        const laneWidth = look.carWidth + current.laneGapM;
        cars.length = snap.cars.length;
        for (let index = 0; index < snap.cars.length; index += 1) {
          const car = snap.cars[index];
          const looks =
            current.appearance.get(car.carIdx) ?? FALLBACK_APPEARANCE;
          const target = cars[index] ?? ({} as RadarDrawCar);
          target.carIdx = car.carIdx;
          target.dist = extrapolatedDist(car, elapsed);
          target.relativeSpeed = car.relativeSpeed;
          target.world = car.lateralM !== undefined;
          target.heading = car.headingRad ?? 0;
          target.lateral =
            car.lateralM !== undefined ? -car.lateralM : -car.lane * laneWidth;
          target.lane = car.lane;
          target.offTrack = car.offTrack;
          target.fill = looks.fill;
          target.textColor = looks.textColor;
          target.label = looks.label;
          target.length = looks.length;
          target.width = looks.width;
          cars[index] = target;
        }
        let followTarget: RadarDrawFollow | null = null;
        if (snap.follow) {
          const { carIdx, dist, isPaceCar } = snap.follow;
          const tracked = isPaceCar
            ? undefined
            : cars.find((car) => car.carIdx === carIdx);
          follow.carIdx = isPaceCar ? null : carIdx;
          follow.dist = tracked ? tracked.dist : dist;
          follow.label = isPaceCar
            ? current.text.pace
            : current.appearance.get(carIdx)?.label
              ? `#${current.appearance.get(carIdx)?.label}`
              : '';
          followTarget = follow;
        }
        hazards.length = 0;
        for (const hazard of snap.hazards ?? []) {
          const dist =
            hazard.dist + (hazard.speed - snap.playerSpeed) * elapsed;
          if (!hazardWanted({ dist, kind: hazard.kind }, look)) continue;
          const target = hazards.length;
          const drawn = (cachedHazards[target] ??= {} as RadarDrawHazard);
          drawn.carIdx = hazard.carIdx;
          drawn.dist = dist;
          drawn.kind = hazard.kind;
          drawn.speed = hazard.speed;
          hazards.push(drawn);
        }
        const playerPct =
          snap.trackLength > 0
            ? snap.playerPct + (snap.playerSpeed * elapsed) / snap.trackLength
            : snap.playerPct;

        const diveOptions = current.dive;
        let diveHints: ReadonlyMap<number, DiveHint> | undefined;
        if (diveOptions.enabled) {
          diveCars.length = 0;
          for (let index = 0; index < snap.cars.length; index += 1) {
            if (snap.cars[index].onPitRoad !== true) diveCars.push(cars[index]);
          }
          diveHints = dives.update(diveCars, {
            time: started / 1000,
            playerLength: look.carLength,
            playerSpeed: snap.playerSpeed,
            brake: snap.focusBrake ?? null,
            cornerInside: diveOptions.cornerSide
              ? cornerInside(
                  current.geometry,
                  snap.trackLength,
                  playerPct,
                  CORNER_AHEAD_M
                )
              : 0,
            suppressed: snap.quiet === true,
            minClosingKmh: diveOptions.minClosingKmh,
            warnSeconds: diveOptions.warnSeconds,
          });
        }

        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        drawRadar(
          ctx,
          {
            size,
            geometry: current.geometry,
            trackLength: snap.trackLength,
            playerPct,
            cars,
            follow: followTarget,
            style: look,
            text: current.text,
            time: started / 1000,
            travelled,
            frameMs,
            dives: diveHints,
            laneWidth,
            hazards,
            poleSideNotice: snap.poleSideNotice,
            roadLane,
            mapFrame: advanceMapFrame(
              snap.mapFrame,
              snap.playerSpeed * elapsed,
              advancedMapFrame
            ),
            roadEdges: snap.roadEdges ?? null,
          },
          ringsLayer
        );
        frameMs = performance.now() - started;
      };
      const intervalMs = 1000 / 60;
      let nextPaintAt = performance.now();
      const paint = (now: number) => {
        const next = advanceFrameDeadline(now, nextPaintAt, intervalMs);
        if (next !== nextPaintAt) {
          // Keep the deadline's phase even across missed frames. Resetting
          // it to now + intervalMs can skip every other refresh near 60 Hz.
          // Advance past missed slots without issuing catch-up paints.
          nextPaintAt = next;
          perfMetrics.measure('radarFrame', drawFrame);
        }
        // Use the refresh timestamp so callback delivery delays cannot move
        // the paint schedule. drawFrame still measures actual elapsed time.
        if (active) handle = requestAnimationFrame(paint);
      };
      paint(performance.now());
      return () => {
        cancelAnimationFrame(handle);
        ringsLayer.dispose();
      };
    }, [size, active, widgetScale, nativeVisible]);

    return (
      <div
        ref={containerRef}
        className="w-full h-full flex items-center justify-center"
      >
        <canvas ref={canvasRef} style={{ width: size, height: size }} />
      </div>
    );
  }
);
RadarDisplay.displayName = 'RadarDisplay';
