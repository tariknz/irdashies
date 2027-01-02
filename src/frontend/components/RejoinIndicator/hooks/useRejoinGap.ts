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
import { getClosingBarMarkers, getClosingBarWidth } from '../closingBar';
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
  privateQualifying: state.privateQualifying,
  carIdxOnPitRoad: state.carIdxOnPitRoad,
  carIdxTrackSurface: state.carIdxTrackSurface,
});

const sameTraffic = (a: RejoinTraffic, b: RejoinTraffic) =>
  a.sessionNum === b.sessionNum &&
  a.carLeftRight === b.carLeftRight &&
  a.privateQualifying === b.privateQualifying &&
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

const rateForGap = (gap: RejoinGap | null | undefined) =>
  gap && ('cars' in gap || (gap.status === 'clear' && gap.seconds !== null))
    ? REJOIN_UPDATE_RATE_HZ
    : undefined;

const useLiveRejoinGap = (
  playerIndex: number | undefined,
  { careGap, stopGap, displayMode }: GapSettings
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
              displayMode,
            },
            hiddenCars
          )
        : null,
    [
      traffic,
      playerIndex,
      paceCarIdx,
      careGap,
      stopGap,
      displayMode,
      hiddenCars,
    ]
  );
  const sameClosingBar = useCallback(
    (a: RejoinGap | null, b: RejoinGap | null) => {
      if (!a || !b) return a === b;
      return (
        sameDisplay(a, b) &&
        getClosingBarWidth(a, careGap) === getClosingBarWidth(b, careGap) &&
        shallow(
          getClosingBarMarkers(a, careGap),
          getClosingBarMarkers(b, careGap)
        )
      );
    },
    [careGap]
  );
  return useChannelSelector('relative-gaps.snapshot', selectGap, {
    enabled,
    rateHzForSelection: rateForGap,
    equality: displayMode === 'closing-bar' ? sameClosingBar : sameDisplay,
  });
};

export const useRejoinGap = demoable(useLiveRejoinGap);
