import { useEffect, useMemo, useRef } from 'react';
import {
  useGripEnvelopeStore,
  useGripEnvelopeVersion,
} from '@irdashies/context';
import { projectGPoint } from '@irdashies/domain/grip/gripMath';
import {
  createTrailBuffer,
  pushTrailSample,
  trailIndex,
} from '@irdashies/domain/grip/trailBuffer';
import { GripGrid } from './GripGrid';
import {
  PLOT_RADIUS,
  VIEW_SIZE,
  buildEnvelopePath,
  buildTrailBandPath,
} from './gripPaths';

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
const TRAIL_BAND_INDICES = Array.from({ length: TRAIL_BANDS }, (_, i) => i);
const CENTER = VIEW_SIZE / 2;

/**
 * Friction circle. The grid is static JSX; the envelope, trail and current dot
 * are persistent SVG elements whose attributes are written directly each frame
 * (the same approach as InputTrace), so a 60 Hz sample stream never re-renders
 * their DOM through React.
 */
export const GripPlot = ({
  latG,
  longG,
  sampleVersion,
  maxG,
  trailSamples,
  showEnvelope,
  showTrail,
  showCurrent,
}: GripPlotProps) => {
  const envelopePathRef = useRef<SVGPathElement>(null);
  const trailBandRefs = useRef<(SVGPathElement | null)[]>([]);
  const currentDotRef = useRef<SVGCircleElement>(null);
  const envelopeVersion = useGripEnvelopeVersion();

  // Reallocated (and so cleared) only when the trail length setting changes.
  const trail = useMemo(
    () => createTrailBuffer(Math.max(2, Math.round(trailSamples))),
    [trailSamples]
  );

  // One new sample: grow the envelope and push onto the trail ring.
  // sampleVersion is a dependency so identical consecutive samples still
  // advance the trail.
  useEffect(() => {
    useGripEnvelopeStore.getState().record(latG, longG);
    pushTrailSample(trail, latG, longG);
  }, [sampleVersion, latG, longG, trail]);

  // Declared after the sample effect so each frame includes the new sample.
  // Also redraws for envelope growth/reset and for setting changes.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const envelopePath = envelopePathRef.current;
      if (envelopePath) {
        const { maxByBucket, version } = useGripEnvelopeStore.getState();
        // The store's version stays 0 until the first sample grows a bucket.
        envelopePath.setAttribute(
          'd',
          version > 0 ? buildEnvelopePath(maxByBucket, maxG, PLOT_RADIUS) : ''
        );
      }

      trailBandRefs.current.forEach((path, band) => {
        path?.setAttribute(
          'd',
          buildTrailBandPath(trail, band, TRAIL_BANDS, maxG, PLOT_RADIUS)
        );
      });

      const dot = currentDotRef.current;
      if (dot && trail.count > 0) {
        const slot = trailIndex(trail, trail.count - 1);
        const point = projectGPoint(
          trail.xs[slot],
          trail.ys[slot],
          maxG,
          PLOT_RADIUS
        );
        dot.setAttribute('cx', point.x.toFixed(1));
        dot.setAttribute('cy', point.y.toFixed(1));
      }
    });

    return () => cancelAnimationFrame(frame);
  }, [
    sampleVersion,
    envelopeVersion,
    trail,
    maxG,
    showEnvelope,
    showTrail,
    showCurrent,
  ]);

  return (
    <svg
      viewBox={`0 0 ${VIEW_SIZE} ${VIEW_SIZE}`}
      className="h-full w-full"
      role="img"
      aria-label="Grip plot"
    >
      <g transform={`translate(${CENTER} ${CENTER})`}>
        <GripGrid maxG={maxG} />
        {showEnvelope && (
          <path
            ref={envelopePathRef}
            className="fill-amber-400/10 stroke-amber-400/90"
            strokeWidth={1.5}
            vectorEffect="non-scaling-stroke"
          />
        )}
        {showTrail &&
          TRAIL_BAND_INDICES.map((band) => (
            <path
              key={band}
              ref={(el) => {
                trailBandRefs.current[band] = el;
              }}
              className="fill-none stroke-sky-400"
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
              strokeOpacity={((band + 1) / TRAIL_BANDS) * 0.85}
              vectorEffect="non-scaling-stroke"
            />
          ))}
        {showCurrent && (
          <circle ref={currentDotRef} r={3.5} className="fill-white" />
        )}
      </g>
    </svg>
  );
};
