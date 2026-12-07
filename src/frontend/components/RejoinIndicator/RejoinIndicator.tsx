/**
 * Main Rejoin Indicator Component
 * Displays a widget showing the gap to the car behind and if its safe to rejoin, need to exercise caution or you should not rejoin until the car has passed
 * Hidden until player is at a user defined speed (Default 30) and not in the pit lane. The gap thresholds are user configured as well
 */

import {
  useTrackStateSnapshot,
  useFocusCarIdx,
  useDrivingState,
  useSessionVisibility,
  useDashboard,
} from '@irdashies/context';
import { useRejoinSettings } from './hooks/useRejoinSettings';
import { useCarBehindGap } from './hooks/useCarBehindGap';
import { speedFromMs } from '@irdashies/utils/units';

export const RejoinIndicator = () => {
  const { isDemoMode } = useDashboard();
  const settings = useRejoinSettings();

  // Must call all hooks in same order every render
  const isSessionVisible = useSessionVisibility(
    settings?.config?.sessionVisibility
  );
  const playerIndex = useFocusCarIdx();
  const trackState = useTrackStateSnapshot();
  const playerInPitStall = trackState?.playerCarInPitStall ?? false;
  const carIdxOnPitRoad = trackState?.carIdxOnPitRoad ?? [];
  const carSpeedForPlayer = trackState?.speed;
  const sessionTime = trackState?.sessionTime ?? 0;
  const sessionState = trackState?.sessionState ?? 0;
  const { isDriving } = useDrivingState();
  const gap = useCarBehindGap(playerIndex);

  // If we don't have dashboard settings or no focused player, hide
  if (!settings) return null;
  if (!isDemoMode && !settings.enabled) return null;
  if (playerIndex === undefined) return null;

  if (!isDemoMode && !isSessionVisible) return null;

  if (!isDemoMode && !isDriving) return null;
  // Read telemetry and computed car speed for the focused car index
  const speedKmH = speedFromMs(carSpeedForPlayer ?? 0, 'km/h');

  const gapLabel = Number.isFinite(gap) ? gap.toFixed(1) : '--';

  const cfg = settings
    ? settings.config
    : { careGap: Number.POSITIVE_INFINITY, stopGap: Number.POSITIVE_INFINITY };
  const status = !Number.isFinite(gap)
    ? { label: 'Clear', color: 'green' }
    : gap >= cfg.careGap
      ? { label: 'Clear', color: 'green' }
      : gap >= cfg.stopGap
        ? { label: 'Caution', color: 'amber' }
        : { label: 'Do Not Rejoin', color: 'red' };

  // Player on pit road uses previously read telemetry
  const playerOnPitRoad =
    playerIndex !== undefined ? !!carIdxOnPitRoad?.[playerIndex] : false;

  // Decide visibility based on configured speed (km/h)
  const isHiddenBySpeed = speedKmH > settings.config.showAtSpeed;

  // Decide visibility based on player location (garage / pit stall / on pit road)
  const isHiddenByLocation = playerInPitStall || playerOnPitRoad;

  // Decide visibility when there is no valid on-track car behind
  const isHiddenByNoCarBehind = !Number.isFinite(gap);

  // Hide during standing start: pre-race session states (< 4) or session time < 3 seconds during racing
  // SessionState 2 = WarmUp/ParadeLaps (pre-race), 3 = GetInCar (unlikely), 4 = Racing
  const isHiddenBySessionStart =
    sessionState < 4 || (sessionState === 4 && sessionTime < 3);

  if (!isDemoMode && isHiddenBySpeed) return null;
  if (!isDemoMode && isHiddenByLocation) return null;
  if (isHiddenByNoCarBehind) return null;
  if (!isDemoMode && isHiddenBySessionStart) return null;

  const statusBg =
    status.color === 'green'
      ? 'bg-green-700'
      : status.color === 'amber'
        ? 'bg-amber-600'
        : 'bg-red-700';

  return (
    <div
      className={`w-full flex justify-between rounded-sm p-2 font-bold text-white ${statusBg}`}
    >
      <div className="text-lg">{gapLabel}s</div>
      <div className="text-lg">{status.label}</div>
    </div>
  );
};

export const RejoinIndicatorDisplay = ({
  gap,
  status,
}: {
  gap?: number | string;
  status?: 'Clear' | 'Caution' | 'Do Not Rejoin';
}) => {
  const statusBg =
    status === 'Clear'
      ? 'bg-green-700'
      : status === 'Caution'
        ? 'bg-amber-600'
        : 'bg-red-700';

  const gapLabel = gap ?? '--s';

  return (
    <div
      className={`w-full flex justify-between rounded-sm p-2 font-bold text-white ${statusBg}`}
    >
      <div className="text-lg">{gapLabel}</div>
      <div className="text-lg">{status}</div>
    </div>
  );
};
