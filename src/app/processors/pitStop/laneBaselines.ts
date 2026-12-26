import type { PitLaneMarkers, PitRaceKind } from '@irdashies/types';
import catalogue from './laneBaselines.json';

// Separate from community consensus. Direct stops are medians for one car.
// Observations weight each official race equally after per-car filtering.
// Calculations use the green segment from a personal best or class reference
// lap and the geometry model. No optimal laps or service-inclusive lap pairs.
interface Layout {
  metres: number;
  kph: number;
  entry: number;
  exit: number;
  measured?: Record<number, { seconds: number; stops: number }>;
  observed?: Record<number, { seconds: number; cars: number; races: number }>;
  calculated: Record<string, number>;
}

const layouts: Record<number, Layout> = catalogue;

export interface LaneBaseline {
  source: 'measured' | 'observed' | 'calculated';
  seconds: number;
}

export function laneBaseline(
  trackId: number,
  metres: number,
  kph: number,
  car: { carId: number; carClassId: number; carPath: string },
  kind: PitRaceKind,
  markers: PitLaneMarkers
): LaneBaseline | undefined {
  const layout = layouts[trackId];
  if (
    !layout ||
    !(Math.abs(metres / layout.metres - 1) < 0.03) ||
    !(Math.abs(kph - layout.kph) < 1)
  )
    return;

  const measured = layout.measured?.[car.carId];
  if (measured) return { source: 'measured', seconds: measured.seconds };
  const observed = kind === 'official' && layout.observed?.[car.carClassId];
  if (observed) return { source: 'observed', seconds: observed.seconds };

  // The calculated value is tied to a specific pair of limiter positions.
  // A local calibration may refer to a different section of the same layout.
  if (
    (markers.pitEntryPct != null &&
      Math.abs(markers.pitEntryPct - layout.entry) > 0.002) ||
    (markers.pitExitPct != null &&
      Math.abs(markers.pitExitPct - layout.exit) > 0.002)
  )
    return;
  const path = car.carPath.toLowerCase().replaceAll(' ', '');
  const seconds =
    layout.calculated[path] ?? layout.calculated['class-' + car.carClassId];
  if (Number.isFinite(seconds) && seconds > 0)
    return { source: 'calculated', seconds };
}
