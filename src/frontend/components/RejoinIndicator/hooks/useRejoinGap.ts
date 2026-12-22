import { useCallback } from 'react';
import { shallow } from 'zustand/shallow';
import {
  useChannelSelector,
  useLeagueView,
  useSessionStore,
  useTrackStateSelector,
} from '@irdashies/context';
import type {
  RelativeGapsSnapshot,
  TrackStateSnapshot,
} from '@irdashies/types';
import { demoable } from '@irdashies/frontend/widgetDemo/demoable';
import {
  getRejoinGap,
  type GapSettings,
  type RejoinGap,
  type RejoinTraffic,
} from '../rejoinGap';
import { REJOIN_UPDATE_RATE_HZ } from '../widgetRuntimeDefinition';

const selectTraffic = (state: TrackStateSnapshot): RejoinTraffic => ({
  sessionNum: state.sessionNum,
  carLeftRight: state.carLeftRight,
  carIdxOnPitRoad: state.carIdxOnPitRoad,
  carIdxTrackSurface: state.carIdxTrackSurface,
});

const sameTraffic = (a: RejoinTraffic, b: RejoinTraffic) =>
  a.sessionNum === b.sessionNum &&
  a.carLeftRight === b.carLeftRight &&
  shallow(a.carIdxOnPitRoad, b.carIdxOnPitRoad) &&
  shallow(a.carIdxTrackSurface, b.carIdxTrackSurface);

const sameDisplay = (a: RejoinGap | null, b: RejoinGap | null) => {
  if (!a || !b || a.status !== b.status) return a === b;
  if ('cars' in a && 'cars' in b && a.cars !== b.cars) return false;
  if ('seconds' in a && 'seconds' in b) {
    return a.seconds?.toFixed(1) === b.seconds?.toFixed(1);
  }
  return true;
};

const sameGapPresence = (a: RejoinGap | null, b: RejoinGap | null) =>
  (a === null) === (b === null);

const useLiveRejoinGap = (
  playerIndex: number | undefined,
  { careGap, stopGap }: GapSettings
) => {
  const enabled = playerIndex !== undefined;
  const hiddenCars = useLeagueView()?.hidden;
  const paceCarIdx =
    useSessionStore((s) => s.session?.DriverInfo?.PaceCarIdx) ?? -1;
  const traffic = useTrackStateSelector(selectTraffic, {
    enabled,
    rateHz: REJOIN_UPDATE_RATE_HZ,
    equality: sameTraffic,
  });
  const selectGap = useCallback(
    (gaps: RelativeGapsSnapshot) =>
      playerIndex !== undefined && traffic
        ? getRejoinGap(
            gaps,
            traffic,
            playerIndex,
            paceCarIdx,
            {
              careGap,
              stopGap,
            },
            hiddenCars
          )
        : null,
    [traffic, playerIndex, paceCarIdx, careGap, stopGap, hiddenCars]
  );
  const gap = useChannelSelector('relative-gaps.snapshot', selectGap, {
    enabled,
    equality: sameGapPresence,
  });
  // Keep the slower selection available while the faster one subscribes.
  const fastGap = useChannelSelector('relative-gaps.snapshot', selectGap, {
    enabled: enabled && gap != null,
    rateHz: REJOIN_UPDATE_RATE_HZ,
    equality: sameDisplay,
  });
  return fastGap === undefined ? gap : fastGap;
};

export const useRejoinGap = demoable(useLiveRejoinGap);
