import { createHash } from 'node:crypto';
import type { ActiveSimulator, FuelLapData } from '@irdashies/types';

export type SavedLap = FuelLapData & { liveSimulator?: ActiveSimulator };
export type ConsumptionTable = Record<
  string,
  { estimate: number; contributors: number }
>;

export function consumptionKey(sim: ActiveSimulator, context: string) {
  // Do not transmit vehicle filenames or arbitrary track names.
  return (
    sim + ':' + createHash('sha256').update(context).digest('hex').slice(0, 24)
  );
}

export function summarizeConsumption(history: Record<string, SavedLap[]>) {
  const rows: Record<string, number> = {};
  for (const [context, laps] of Object.entries(history)) {
    if (!Array.isArray(laps)) continue;
    for (const sim of ['iracing', 'lmu'] as const) {
      const clean = laps.filter(
        (l) =>
          l?.liveSimulator === sim &&
          l.isGreenFlag === true &&
          l.isValidForCalc === true &&
          !l.isOutLap &&
          !l.isInLap &&
          !l.wasTowed
      );
      if (clean.length < 3) continue;
      const key = consumptionKey(sim, context);
      function add(metric: string, values: (number | undefined)[]) {
        const usage = values
          .filter(
            (v): v is number => typeof v === 'number' && v >= 0.01 && v <= 100
          )
          .sort((a, b) => a - b);
        if (usage.length < 3) return;
        const mid = Math.floor(usage.length / 2);
        rows[metric + ':' + key] =
          usage.length % 2 ? usage[mid] : (usage[mid - 1] + usage[mid]) / 2;
      }
      add(
        'fuel',
        clean.map((l) => l.fuelUsed)
      );
      if (sim === 'lmu')
        add(
          'energy',
          clean.map((l) => l.virtualEnergyUsed)
        );
    }
  }
  return rows;
}

export function parseConsumption(data: unknown): ConsumptionTable | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const rows: ConsumptionTable = {};
  for (const [key, value] of Object.entries(data)) {
    if (
      !/^(fuel:(iracing|lmu)|energy:lmu):[a-f0-9]{24}$/.test(key) ||
      !value ||
      typeof value !== 'object' ||
      Object.keys(value).length !== 2 ||
      typeof value.estimate !== 'number' ||
      !(value.estimate >= 0.01 && value.estimate <= 100) ||
      !Number.isSafeInteger(value.contributors) ||
      value.contributors < 5
    )
      return null;
    rows[key] = { estimate: value.estimate, contributors: value.contributors };
  }
  return rows;
}
