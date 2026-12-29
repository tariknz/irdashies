import type { FuelLapData, FuelProjectionSnapshot } from '@irdashies/types';
import { FuelProjectionEngine } from '../../../src/shared/fuel/FuelProjectionEngine';

export interface RecordedFuel {
  laps: readonly FuelLapData[];
  lapStart: { lastLap: number; lapStartFuel: number; lapCrossingTime: number };
}

// The normal processor first sees the car partway around a lap. Enrich
// only the site's cloned delivery with history from before that frame.
export function createRecordedFuelProjection({ laps, lapStart }: RecordedFuel) {
  const projection = new FuelProjectionEngine(
    { now: () => 0 },
    { debug: () => undefined }
  );
  return (snapshot: FuelProjectionSnapshot) => {
    const { currentLap, fuelLevel, lapDistPct, engine } = snapshot;
    if (currentLap < lapStart.lastLap) return;
    const completed = snapshot.completedLaps.filter(
      (lap) => lap.lapNumber > lapStart.lastLap
    );
    snapshot.completedLaps = [...completed, ...laps];
    const valid = snapshot.completedLaps.filter((lap) => lap.isValidForCalc);
    if (!valid.length) return;
    snapshot.lastLapUsage = valid[0].fuelUsed;
    const avgConsumption =
      valid.reduce((sum, lap) => sum + lap.fuelUsed, 0) / valid.length;
    if (currentLap === lapStart.lastLap) Object.assign(engine, lapStart);
    snapshot.currentLapUsage = Math.max(0, engine.lapStartFuel - fuelLevel);
    snapshot.projectedLapUsage = projection.project({
      avgConsumption,
      currentFuel: fuelLevel,
      currentLapUsage: snapshot.currentLapUsage,
      lap: currentLap,
      lapDistPct,
      lapStartFuel: engine.lapStartFuel,
      lastLapUsage: snapshot.lastLapUsage,
      qualifyConsumption: null,
    });
  };
}
