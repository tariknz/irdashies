import {
  useTrackStateSelector,
  useFocusCarIdx,
  useDrivingState,
} from '@irdashies/context';
import { useWidgetVisibility } from '@irdashies/domain/widgetPresentation/useWidgetVisibility';
import { speedFromMs } from '@irdashies/utils/units';
import { useRejoinSettings } from './hooks/useRejoinSettings';
import { useRejoinGap } from './hooks/useRejoinGap';
import type { RejoinGap } from './rejoinGap';

export const RejoinIndicator = () => {
  const { enabled, config } = useRejoinSettings();
  const playerIndex = useFocusCarIdx();
  const { isDriving } = useDrivingState();
  const showAtCurrentSpeedAndLocation = useTrackStateSelector(
    (state) =>
      playerIndex !== undefined &&
      !state.playerCarInPitStall &&
      !state.carIdxOnPitRoad[playerIndex] &&
      speedFromMs(state.speed, 'km/h') <= config.showAtSpeed &&
      // Suppress standing starts.
      (state.sessionState > 4 ||
        (state.sessionState === 4 && state.sessionTime >= 3))
  );
  const visible = useWidgetVisibility(
    config.sessionVisibility,
    enabled,
    isDriving,
    showAtCurrentSpeedAndLocation ?? false
  );
  const gap = useRejoinGap(visible ? playerIndex : undefined, config);
  if (!visible || !gap) return null;

  return <RejoinIndicatorDisplay gap={gap} />;
};

export const RejoinIndicatorDisplay = ({ gap }: { gap: RejoinGap }) => {
  const background =
    gap.status === 'clear'
      ? 'bg-green-700'
      : gap.status === 'caution'
        ? 'bg-amber-600'
        : 'bg-red-700';

  let label = 'Hold';
  let detail: string;
  if (gap.status === 'clear') {
    label = 'Clear';
    detail =
      gap.seconds === null
        ? 'No cars behind'
        : `${gap.seconds.toFixed(1)}s gap`;
  } else if ('cars' in gap) {
    const action = gap.status === 'caution' ? 'Caution' : 'Hold';
    label = `${action} · ${gap.cars} ${gap.cars === 1 ? 'car' : 'cars'}`;
    detail = gap.seconds < 0.05 ? '' : `${gap.seconds.toFixed(1)}s`;
  } else {
    detail = gap.status === 'alongside' ? 'Car alongside' : 'Gap unknown';
  }

  return (
    <div
      className={`flex w-full flex-wrap justify-between gap-x-2 rounded-sm p-2 text-lg font-bold text-white tabular-nums ${background}`}
    >
      <span>{detail}</span>
      <span>{label}</span>
    </div>
  );
};
