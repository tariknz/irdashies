import { memo, useCallback, useEffect, useRef } from 'react';
import { useGripEnvelopeStore, useGripEnvelopeVersion } from '@irdashies/context';
import {
  GRIP_ENVELOPE_BUCKET_COUNT,
  angleForBucket,
  projectEnvelopePoint,
  projectGPoint,
} from '@irdashies/domain/grip/gripMath';

interface GripPlotProps {
  /** Lateral acceleration in g, positive to the right. */
  latG: number;
  /** Longitudinal acceleration in g, positive forward. */
  longG: number;
  /** Bumps on every new telemetry sample so a stationary car still advances the trail. */
  sampleVersion: number;
  maxG: number;
  trailSamples: number;
  showEnvelope: boolean;
  showTrail: boolean;
  showCurrent: boolean;
}

const TRAIL_BANDS = 8;
const PADDING = 6;

/**
 * Friction circle drawn on a canvas. The trail lives in a fixed-size ring
 * buffer and the envelope is read straight from the store's in-place array, so
 * a 60 Hz sample stream never allocates or re-renders React.
 */
export const GripPlot = memo(
  ({
    latG,
    longG,
    sampleVersion,
    maxG,
    trailSamples,
    showEnvelope,
    showTrail,
    showCurrent,
  }: GripPlotProps) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const sizeRef = useRef({ width: 0, height: 0 });
    const trailRef = useRef({
      xs: new Float32Array(0),
      ys: new Float32Array(0),
      count: 0,
      head: 0,
    });
    const latestRef = useRef({ latG, longG });
    const envelopeVersion = useGripEnvelopeVersion();

    const draw = useCallback(() => {
      const canvas = canvasRef.current;
      const { width, height } = sizeRef.current;
      const ctx = canvas?.getContext('2d');
      if (!canvas || !ctx || width === 0 || height === 0) return;

      const dpr = window.devicePixelRatio || 1;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const radius = Math.max(0, Math.min(width, height) / 2 - PADDING);
      ctx.translate(width / 2, height / 2);

      // Reference rings every whole g, plus the rim, and the two axes.
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.fillStyle = 'rgba(148, 163, 184, 0.5)';
      ctx.font = '10px sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      for (let g = 1; g <= maxG; g += 1) {
        const ringRadius = (g / maxG) * radius;
        ctx.beginPath();
        ctx.arc(0, 0, ringRadius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillText(`${g}g`, 3, -ringRadius + 11);
      }
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-radius, 0);
      ctx.lineTo(radius, 0);
      ctx.moveTo(0, -radius);
      ctx.lineTo(0, radius);
      ctx.stroke();

      if (showEnvelope) {
        const { maxByBucket } = useGripEnvelopeStore.getState();
        let hasData = false;
        ctx.beginPath();
        for (let i = 0; i < GRIP_ENVELOPE_BUCKET_COUNT; i += 1) {
          if (maxByBucket[i] > 0) hasData = true;
          const point = projectEnvelopePoint(
            maxByBucket[i],
            angleForBucket(i),
            maxG,
            radius
          );
          if (i === 0) ctx.moveTo(point.x, point.y);
          else ctx.lineTo(point.x, point.y);
        }
        if (hasData) {
          ctx.closePath();
          ctx.fillStyle = 'rgba(251, 191, 36, 0.12)';
          ctx.fill();
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = 'rgba(251, 191, 36, 0.9)';
          ctx.stroke();
        }
      }

      const trail = trailRef.current;
      const capacity = trail.xs.length;

      if (showTrail && trail.count > 1) {
        ctx.lineWidth = 2;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        const oldest = (trail.head - trail.count + capacity) % capacity;
        const segments = trail.count - 1;
        for (let band = 0; band < TRAIL_BANDS; band += 1) {
          const from = Math.floor((band * segments) / TRAIL_BANDS);
          const to = Math.floor(((band + 1) * segments) / TRAIL_BANDS);
          if (to <= from) continue;
          ctx.strokeStyle = `rgba(56, 189, 248, ${((band + 1) / TRAIL_BANDS) * 0.85})`;
          ctx.beginPath();
          for (let s = from; s <= to; s += 1) {
            const index = (oldest + s) % capacity;
            const point = projectGPoint(
              trail.xs[index],
              trail.ys[index],
              maxG,
              radius
            );
            if (s === from) ctx.moveTo(point.x, point.y);
            else ctx.lineTo(point.x, point.y);
          }
          ctx.stroke();
        }
      }

      if (showCurrent) {
        const point = projectGPoint(
          latestRef.current.latG,
          latestRef.current.longG,
          maxG,
          radius
        );
        ctx.beginPath();
        ctx.arc(point.x, point.y, 4, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
      }
    }, [maxG, showEnvelope, showTrail, showCurrent]);

    // Keep the canvas backing store matched to its CSS size and pixel ratio.
    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const resize = () => {
        const rect = canvas.getBoundingClientRect();
        const dpr = window.devicePixelRatio || 1;
        sizeRef.current = { width: rect.width, height: rect.height };
        canvas.width = Math.round(rect.width * dpr);
        canvas.height = Math.round(rect.height * dpr);
        draw();
      };
      resize();
      const observer = new ResizeObserver(resize);
      observer.observe(canvas);
      return () => observer.disconnect();
    }, [draw]);

    // One new sample: grow the envelope, push onto the trail ring, redraw.
    useEffect(() => {
      latestRef.current = { latG, longG };
      useGripEnvelopeStore.getState().record(latG, longG);

      const capacity = Math.max(2, Math.round(trailSamples));
      let trail = trailRef.current;
      if (trail.xs.length !== capacity) {
        trail = {
          xs: new Float32Array(capacity),
          ys: new Float32Array(capacity),
          count: 0,
          head: 0,
        };
        trailRef.current = trail;
      }
      trail.xs[trail.head] = latG;
      trail.ys[trail.head] = longG;
      trail.head = (trail.head + 1) % capacity;
      trail.count = Math.min(trail.count + 1, capacity);

      draw();
      // sampleVersion, not latG/longG, drives this so identical consecutive
      // samples still advance the trail.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sampleVersion]);

    // Redraw for envelope growth/reset and for setting changes.
    useEffect(() => {
      draw();
    }, [draw, envelopeVersion]);

    return (
      <canvas ref={canvasRef} className="h-full w-full" aria-label="Grip plot" />
    );
  }
);
GripPlot.displayName = 'GripPlot';
