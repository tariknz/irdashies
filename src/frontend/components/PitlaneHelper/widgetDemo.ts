import type { PitlaneHelperWidgetSettings } from '@irdashies/types';
import {
  defineWidgetDemo,
  demoValue,
} from '@irdashies/frontend/widgetDemo/demoable';
import {
  shouldShowPitExitInputs,
  usePitlaneHelperView,
  type PitlaneHelperView,
} from './hooks/usePitlaneHelperView';

const DEMO_SPEED: PitlaneHelperView['speed'] = {
  deltaKph: 2.5,
  deltaMph: 1.6,
  limitKph: 60,
  limitMph: 37.3,
  hasLimit: true,
  speedKph: 62.5,
  speedMph: 38.8,
  colorClass: 'text-red-500',
  isPulsing: false,
  isSpeeding: true,
  isSeverelyOver: false,
};

const DEMO_POSITION: PitlaneHelperView['position'] = {
  distanceToPit: 45,
  distanceToPitEntry: 0,
  distanceToPitExit: 85,
  progressPercent: 75,
  isApproaching: true,
  pitboxPct: 0.85,
  playerPct: 0.8,
  isEarlyPitbox: false,
};

const DEMO_TRAFFIC: PitlaneHelperView['traffic'] = {
  carsAhead: 2,
  carsBehind: 1,
  totalCars: 3,
};

export const demoPitlaneHelperView = (
  config: PitlaneHelperWidgetSettings['config']
): PitlaneHelperView => ({
  isVisible: true,
  speed: DEMO_SPEED,
  position: DEMO_POSITION,
  displayKph: (config.speedUnit ?? 'auto') !== 'mph',
  onPitRoad: true,
  inBlendZone: false,
  limiterWarning: {
    showWarning: config.enablePitLimiterWarning,
    warningText: 'ENGAGE PIT LIMITER',
    isTeamRaceWarning: false,
  },
  shouldShowInputs: shouldShowPitExitInputs(
    config,
    true,
    DEMO_POSITION.distanceToPit
  ),
  showEarlyPitboxWarning: config.enableEarlyPitboxWarning,
  traffic: DEMO_TRAFFIC,
});

const useDemoPitlaneHelperView = (
  config: PitlaneHelperWidgetSettings['config']
): PitlaneHelperView => demoPitlaneHelperView(config);

export default defineWidgetDemo('pitlanehelper', [
  demoValue(usePitlaneHelperView, useDemoPitlaneHelperView),
]);
