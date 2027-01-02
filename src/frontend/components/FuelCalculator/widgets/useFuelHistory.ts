import { useMemo } from 'react';
import type { FuelLapData } from '@irdashies/types';
import { useFuelStore } from '@irdashies/context';
import { demoable } from '@irdashies/frontend/widgetDemo/demoable';
import type { ConsumptionGraphData } from './ConsumptionGraphWidget';

export type FuelHistoryType = 'table' | 'line' | 'histogram';

export interface FuelHistoryRequest {
  type: FuelHistoryType;
  tableLapCount: number;
  graphLapCount: number;
  visible: boolean;
}

export interface FuelHistoryView {
  rows: FuelLapData[];
  graph: ConsumptionGraphData | null;
  sample: boolean;
}

const useLiveFuelHistory = ({
  type,
  tableLapCount,
  graphLapCount,
}: FuelHistoryRequest): FuelHistoryView => {
  const lapHistory = useFuelStore((state) => state.lapHistory);
  const projectionLaps = useFuelStore((state) => state.projectionLaps);
  const currentSessionNum = useFuelStore((state) => state.sessionNum);

  const rows = useMemo(() => {
    if (type !== 'table') return [];
    // The lap-number map can overwrite a new race lap with a preserved qualifying lap.
    const history = projectionLaps.length
      ? projectionLaps
      : Array.from(lapHistory.values());
    return history
      .filter(
        (lap) =>
          !lap.isHistorical &&
          (currentSessionNum < 0 || lap.sessionNum === currentSessionNum) &&
          lap.lapNumber >= 1 &&
          Number.isFinite(lap.fuelUsed) &&
          lap.fuelUsed > 0
      )
      .sort((a, b) => b.timestamp - a.timestamp || b.lapNumber - a.lapNumber)
      .slice(0, tableLapCount);
  }, [lapHistory, projectionLaps, currentSessionNum, tableLapCount, type]);

  const graph = useMemo(() => {
    if (type === 'table') return null;
    // Convert Map to array and sort by lap number descending
    const history = Array.from(lapHistory.values()).sort(
      (a, b) => b.lapNumber - a.lapNumber
    );

    // Filter to valid laps (not out-laps) and take last N
    // Allow Lap 1 even if it's an out-lap (e.g. standing start) as long as it has valid fuel data
    const validLaps = history
      .filter(
        (lap) => (!lap.isOutLap || lap.lapNumber >= 1) && lap.fuelUsed > 0
      )
      .slice(0, graphLapCount)
      .reverse(); // Oldest to newest for graph

    if (validLaps.length < 2) return null;

    const fuelValues = validLaps.map((lap) => lap.fuelUsed);
    const avgFuel =
      fuelValues.reduce((sum, v) => sum + v, 0) / fuelValues.length;
    const minFuel = Math.min(...fuelValues);
    const maxFuel = Math.max(...fuelValues);

    return {
      laps: validLaps,
      fuelValues,
      avgFuel,
      minFuel,
      maxFuel,
    } as ConsumptionGraphData;
  }, [lapHistory, type, graphLapCount]);

  return { rows, graph, sample: false };
};

export const useFuelHistory = demoable(useLiveFuelHistory);
