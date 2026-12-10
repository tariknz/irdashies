import { shallow } from 'zustand/shallow';
import { useTrackStateSelector } from '@irdashies/context';
import type {
  PitlaneHelperWidgetSettings,
  TrackStateSnapshot,
} from '@irdashies/types';
import { demoable } from '@irdashies/frontend/widgetDemo/demoable';
import { usePitSpeed, type PitSpeedResult } from './usePitSpeed';
import {
  usePitboxPosition,
  type PitboxPositionResult,
} from './usePitboxPosition';
import { usePitlaneVisibility } from './usePitlaneVisibility';
import {
  usePitLimiterWarning,
  type PitLimiterWarningResult,
} from './usePitLimiterWarning';
import {
  usePitlaneTraffic,
  type PitlaneTrafficResult,
} from './usePitlaneTraffic';

type PitlaneHelperConfig = PitlaneHelperWidgetSettings['config'];

export interface PitlaneHelperView {
  isVisible: boolean;
  speed: PitSpeedResult;
  position: PitboxPositionResult;
  displayKph: boolean;
  onPitRoad: boolean;
  inBlendZone: boolean;
  limiterWarning: PitLimiterWarningResult;
  shouldShowInputs: boolean | undefined;
  showEarlyPitboxWarning: boolean;
  traffic: PitlaneTrafficResult;
}

const EMPTY_PIT_STATE: readonly [number, boolean, number | undefined] = [
  3,
  false,
  undefined,
];

const selectPitState = (snapshot: TrackStateSnapshot) =>
  [
    snapshot.playerTrackSurface,
    snapshot.onPitRoad,
    snapshot.displayUnits,
  ] as const;

export const shouldShowPitExitInputs = (
  config: PitlaneHelperConfig,
  onPitRoad: boolean,
  distanceToPit: number
): boolean | undefined => {
  const atPitbox = Math.abs(distanceToPit) < 10;
  const afterPitbox = distanceToPit < -10;
  return (
    config.showPitExitInputs &&
    onPitRoad &&
    (config.showInputsPhase === 'always' ||
      (config.showInputsPhase === 'atPitbox' && atPitbox) ||
      (config.showInputsPhase === 'afterPitbox' && afterPitbox))
  );
};

const useLivePitlaneHelperView = (
  config: PitlaneHelperConfig
): PitlaneHelperView => {
  const [surface, onPitRoad, displayUnits] =
    useTrackStateSelector(selectPitState, { equality: shallow }) ??
    EMPTY_PIT_STATE;

  const speed = usePitSpeed();
  const position = usePitboxPosition(
    config.approachDistance,
    config.earlyPitboxThreshold
  );
  const isVisible = usePitlaneVisibility();
  const limiterWarning = usePitLimiterWarning(config.enablePitLimiterWarning);
  const traffic = usePitlaneTraffic(config.showPitlaneTraffic);

  const speedUnit = config?.speedUnit ?? 'auto';
  const displayKph =
    speedUnit === 'km/h' || (speedUnit === 'auto' && (displayUnits ?? 0) === 1);

  return {
    isVisible,
    speed,
    position,
    displayKph,
    onPitRoad,
    inBlendZone: surface === 2 && !onPitRoad,
    limiterWarning,
    shouldShowInputs: shouldShowPitExitInputs(
      config,
      onPitRoad,
      position.distanceToPit
    ),
    showEarlyPitboxWarning:
      config.enableEarlyPitboxWarning && onPitRoad && position.isEarlyPitbox,
    traffic,
  };
};

export const usePitlaneHelperView = demoable(useLivePitlaneHelperView);
