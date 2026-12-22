import { useMemo, useState } from 'react';
import type { StartingGridConfig, GridPlayback } from '@irdashies/types';
import { gridConfig } from '@irdashies/domain/broadcast/gridModel';
import { usePresentation } from '@irdashies/domain/broadcast/useGrid';
import { GridView } from './StartingGrid';
import { sample } from './sample';
export function GridPreview({
  config,
  still = false,
}: {
  config?: Partial<StartingGridConfig>;
  still?: boolean;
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
  const view = usePresentation(sample, c, state, 'pro');
  return <GridView view={view} />;
}
