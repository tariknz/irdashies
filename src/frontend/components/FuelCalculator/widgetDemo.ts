import { useMemo } from 'react';
import { useDemoFrame, useFuelStore } from '@irdashies/context';
import {
  defineWidgetDemo,
  demoValue,
} from '@irdashies/frontend/widgetDemo/demoable';
import {
  everySeconds,
  steppedDemoFrame,
} from '@irdashies/utils/steppedDemoFrame';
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
  demoValue(useFuelCalculation, useDemoFuelCalculation),
  demoValue(useFuelHistory, useDemoFuelHistory),
]);
