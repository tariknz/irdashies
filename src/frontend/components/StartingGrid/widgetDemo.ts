import { useMemo, useState } from 'react';
import type { GridPlayback } from '@irdashies/types';
import {
  defineWidgetDemo,
  demoValue,
} from '@irdashies/frontend/widgetDemo/demoable';
import { useGrid, usePresentation } from '@irdashies/domain/broadcast/useGrid';
import { useBroadcastConfig } from '@irdashies/domain/broadcast/useBroadcastConfig';
import { gridConfig } from '@irdashies/domain/broadcast/gridModel';
import { sample } from './demoData';

function useDemoGrid() {
  const config = useBroadcastConfig('startinggrid');
  const c = useMemo(
    () => gridConfig({ ...config, finish: 'loop', selectedClass: 'pro' }),
    [config]
  );
  const [state] = useState<GridPlayback>(() => ({
    mode: 'manual',
    paused: false,
    offset: 0,
    started: Date.now(),
    gridding: true,
  }));
  return usePresentation(sample, c, state, 'pro');
}
export default defineWidgetDemo('startinggrid', [
  demoValue(useGrid, useDemoGrid),
]);
