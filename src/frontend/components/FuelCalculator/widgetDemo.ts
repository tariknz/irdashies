import { usePitRejoin, type RejoinData } from './widgets/usePitRejoin';
import { useMemo } from 'react';
import { useFuelStore } from '@irdashies/context';
import { useDemoFrame } from '@irdashies/frontend/widgetDemo/demoFrame';
import {
  defineWidgetDemo,
  demoValue,
} from '@irdashies/frontend/widgetDemo/demoable';
import {
  everySeconds,
  steppedDemoFrame,
} from '@irdashies/frontend/widgetDemo/demoFrame';
import { demoFuelData, demoFuelHistory, getDemoFuelGraph } from './demoData';
import type { FuelCalculation } from './types';
import { useFuelCalculation } from './useFuelCalculation';
import {
  useFuelHistory,
  type FuelHistoryRequest,
  type FuelHistoryView,
} from './widgets/useFuelHistory';

const useDemoFuelCalculation = (): FuelCalculation | null => demoFuelData;

const useDemoFuelHistory = ({
  type,
  tableLapCount,
  graphLapCount,
  visible,
}: FuelHistoryRequest): FuelHistoryView => {
  const currentSessionNum = useFuelStore((state) => state.sessionNum);
  const tableAt = useMemo(
    () =>
      steppedDemoFrame(everySeconds(1), (elapsedSec) =>
        demoFuelHistory(tableLapCount, currentSessionNum, elapsedSec)
      ),
    [tableLapCount, currentSessionNum]
  );
  const graphAt = useMemo(
    () =>
      steppedDemoFrame(everySeconds(1), (elapsedSec) =>
        getDemoFuelGraph(elapsedSec, graphLapCount)
      ),
    [graphLapCount]
  );
  const rows = useDemoFrame(visible && type === 'table', tableAt);
  const graph = useDemoFrame(visible && type !== 'table', graphAt);
  return { rows: rows ?? [], graph: graph ?? null, sample: true };
};

export default defineWidgetDemo('fuel', [
  demoValue(usePitRejoin, (): RejoinData => ({
    drivers: [
      { CarIdx: 1, CarNumber: '24', UserName: 'Alex Morgan' },
      { CarIdx: 2, CarNumber: '12', UserName: 'Sam Lee' },
    ],
    prediction: {
      state: 'ok',
      position: {
        classBefore: 4,
        classAfter: 7,
        overallBefore: 12,
        overallAfter: 16,
      },
      loss: 31.2,
      needed: true,
      inStop: false,
      uncertain: false,
      ahead: 1,
      aheadGap: 2.8,
      behind: 2,
      behindGap: 1.6,
    },
  })),
  demoValue(useFuelCalculation, useDemoFuelCalculation),
  demoValue(useFuelHistory, useDemoFuelHistory),
]);
