import type {
  PitServiceProfile,
  PitStopRecord,
  ReferenceLap,
} from '@irdashies/types';
import type { StrategyRow } from '../../../types/pitStrategy';
import { DEFAULT_STOP_OVERHEAD_SECONDS as overhead } from './pitServiceRules';
import { serviceSeconds, spanSeconds, lapSeconds } from './pitStopModel';

export interface ForecastInput {
  profile?: PitServiceProfile;
  stops: readonly PitStopRecord[];
  completed: number;
  total: number;
  required: number;
  lane: number;
  time: number;
  known: boolean;
}

export function forecast({
  profile,
  stops,
  completed,
  total,
  required,
  lane,
  time,
  known,
}: ForecastInput) {
  const last = stops.at(-1);
  const owed = Math.max(0, required - stops.length);
  const empty = { next: null, loss: null, cpsOnly: false };
  if (!known || total <= 0) return empty;
  if (completed >= total) return { ...empty, loss: 0 };
  if (
    !profile ||
    !(profile.fuelPerLap > 0 && profile.tankLitres > 0 && profile.fuelRate > 0)
  ) {
    const length = (last?.lap ?? 0) - (stops.at(-2)?.lap ?? 0);
    const lap = (last?.lap ?? 0) + length;
    return {
      ...empty,
      next: length > 0 && lap > completed && lap < total ? lap : null,
    };
  }
  const { tankLitres: tank, fuelPerLap: burn, fuelRate: rate } = profile;
  const fuelService = (fuelLitres: number) =>
    serviceSeconds(
      {
        fuelLitresPerSecond: rate,
        overheadSeconds: overhead,
        fourTyreSeconds: 0,
        sequencing: 'simultaneous',
      },
      { fuelLitres, tyres: 0, repairSeconds: 0 }
    );
  let fuel = tank;
  let previous = 0;
  let inBoxLoss = 0;
  for (const stop of stops) {
    if (stop.interrupted || stop.lap < previous) return empty;
    // Rival service is inferred. Never credit more than the available space.
    const seconds =
      stop.stallSeconds +
      (stop.stallEnteredAt === null
        ? 0
        : Math.max(0, time - stop.stallEnteredAt));
    const before = Math.max(0, fuel - (stop.lap - previous) * burn);
    if (stop.stallEnteredAt != null) {
      // Estimate the top-up in progress once. The live gap already includes
      // elapsed time in the lane and box, so only unserved work remains.
      const fill = Math.min(
        tank - before,
        Math.max(0, (total - stop.lap) * burn - before)
      );
      fuel = before + fill;
      inBoxLoss = Math.max(0, fuelService(fill || 0.5) - seconds);
    } else {
      fuel = Math.min(tank, before + Math.max(0, seconds - overhead) * rate);
    }
    previous = stop.lap;
  }
  const fromLap = Math.max(previous, completed);
  const onBoard = Math.max(0, fuel - (fromLap - previous) * burn);
  const litres = Math.max(0, (total - fromLap) * burn - onBoard);
  const refills = Math.ceil(litres / tank);
  const count = Math.max(owed, refills);
  // Charge the total fuel once, overhead per stop and a timing-only splash for extra CPS.
  const service = count
    ? fuelService(litres + 0.5 * (count - refills)) + (count - 1) * overhead
    : 0;
  return {
    next: refills
      ? Math.max(completed, Math.floor(fromLap + onBoard / burn))
      : null,
    loss: count * lane + service + inBoxLoss,
    cpsOnly: owed > 0 && !refills,
  };
}

export function rankStrategy(
  field: { row: StrategyRow; gap: number | null; loss: number | null }[]
) {
  // A missing rival can change everybody's rank. Do not compress the field around it.
  const sorted: { row: StrategyRow; adjusted: number }[] = [];
  for (const { row, gap, loss } of field) {
    if (gap === null || loss === null) return;
    sorted.push({ row, adjusted: gap + loss });
  }
  sorted.sort(
    (a, b) => a.adjusted - b.adjusted || a.row.position - b.row.position
  );
  sorted.forEach(({ row }, i) => {
    row.effective = i + 1;
  });
}

interface Progress {
  lap: number;
  pct: number;
  pit: boolean;
}

export function strategyInterval(
  ahead: Progress,
  behind: Progress,
  estimate: number,
  ref?: ReferenceLap
): number | null {
  for (const { lap, pct } of [ahead, behind]) {
    if (!Number.isInteger(lap) || lap < 0 || !(pct >= 0 && pct <= 1))
      return null;
  }
  // spanSeconds already accounts for the fractional lap across the line.
  const distance = ahead.lap - behind.lap + (ahead.pct - behind.pct);
  if (distance < 0) return null;
  if (ref && !ahead.pit && !behind.pit) {
    const duration = lapSeconds(ref);
    const span = spanSeconds(ref, behind.pct, ahead.pct);
    if (
      Number.isFinite(duration) &&
      duration > 1 &&
      span !== null &&
      Number.isFinite(span) &&
      span >= 0
    )
      return (
        (ahead.lap - behind.lap + Math.floor(ahead.pct - behind.pct)) *
          duration +
        span
      );
  }
  return Number.isFinite(estimate) && estimate > 1 ? distance * estimate : null;
}
