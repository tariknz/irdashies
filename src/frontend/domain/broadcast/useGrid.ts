import { useT } from '@irdashies/i18n';
import { useMemo, useEffect, useReducer } from 'react';
import {
  useChannelSnapshot,
  useDriverCarIdx,
  useHiddenWidgetIds,
  useSessionDrivers,
  useSessionQualifyingResults,
  useSessionQualifyPositions,
  useSessionType,
  standingsSelectors,
  useStandingsSelector,
} from '@irdashies/context';
import {
  leagueClassKeyOf,
  type GridPlayback,
  type StartingGridConfig,
} from '@irdashies/types';
import { demoable } from '@irdashies/frontend/widgetDemo/demoable';
import { normalizeQualifyingResults } from '@irdashies/domain/standings/useQualifyingGrid';
import { useBroadcastConfig } from '@irdashies/domain/broadcast/useBroadcastConfig';
import { useBroadcastExcludedCarIdxs } from '@irdashies/domain/broadcast/useBroadcastExcludedCarIdxs';
import {
  entries,
  frameAt,
  gridAvailable,
  gridConfig,
  timeline,
  type Entry,
} from './gridModel';

export function usePresentation(
  field: Entry[],
  c: StartingGridConfig,
  state: GridPlayback | undefined,
  mine?: string,
  available = true
) {
  const t = useMemo(
    () => timeline(field, c, mine, state?.classKey),
    [field, c, mine, state?.classKey]
  );
  const [tick, wake] = useReducer(() => clock(), 0);
  const frame = useMemo(
    () =>
      available && state
        ? frameAt(t, c, state, Math.max(tick, clock()))
        : undefined,
    [available, state, t, c, tick]
  );
  useEffect(() => {
    if (frame?.wait === undefined) return;
    const id = setTimeout(wake, frame.wait);
    return () => clearTimeout(id);
  }, [frame]);
  return { t, c, state, frame, available };
}
function clock() {
  return Date.now();
}
export const useGrid = demoable(function useLiveGrid() {
  const t = useT('widgets/startinggrid');
  const config = useBroadcastConfig('startinggrid');
  const c = useMemo(() => gridConfig(config), [config]);
  const drivers = useSessionDrivers();
  const idx = useDriverCarIdx();
  const player = drivers?.find((d) => d.CarIdx === idx);
  const exclusions = useBroadcastExcludedCarIdxs();
  const num = useStandingsSelector(standingsSelectors.sessionNum);
  const sessionType = useSessionType(num ?? undefined);
  const available = useStandingsSelector((snapshot) =>
    gridAvailable(sessionType, snapshot, drivers)
  );
  const raw = useSessionQualifyingResults();
  const heat = useSessionQualifyPositions(num ?? undefined);
  const field = useMemo(
    () =>
      entries(
        drivers,
        normalizeQualifyingResults(raw, heat),
        exclusions,
        c.nicknames,
        t
      ),
    [drivers, raw, heat, exclusions, c.nicknames, t]
  );
  const playback = useChannelSnapshot('grid.playback', 10);
  const hidden = useHiddenWidgetIds().has('startinggrid');
  return usePresentation(
    field,
    c,
    hidden ? undefined : playback,
    player ? leagueClassKeyOf(player) : undefined,
    available ?? false
  );
});
export type Presentation = ReturnType<typeof useGrid>;
