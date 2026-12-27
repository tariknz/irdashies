import { useMemo, useState } from 'react';
import type { StartingGridConfig, GridPlayback } from '@irdashies/types';
import { gridConfig } from '@irdashies/domain/broadcast/gridModel';
import { usePresentation } from '@irdashies/domain/broadcast/useGrid';
import { GridView } from './StartingGrid';
import { sample } from './demoData';
export function GridPreview({
  config,
  still = false,
  field = sample,
}: {
  config?: Partial<StartingGridConfig>;
  still?: boolean;
  field?: typeof sample;
}) {
  const c = useMemo(
    () => ({
      ...gridConfig(config),
      finish: 'loop' as const,
      selectedClass: 'pro',
    }),
    [config]
  );
  const [state] = useState<GridPlayback>(() => ({
    mode: 'manual',
    paused: still,
    offset: 0,
    started: Date.now(),
    gridding: true,
  }));
  const view = usePresentation(field, c, state, 'pro');
  return <GridView view={view} />;
}
