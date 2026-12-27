import {
  useTrackStateSelector,
  useFocusCarIdx,
  useDrivingState,
} from '@irdashies/context';
import { useWidgetVisibility } from '@irdashies/domain/widgetPresentation/useWidgetVisibility';
import {
  getWidgetDefaultConfig,
  type RejoinIndicatorConfig,
} from '@irdashies/types';
import { speedFromMs } from '@irdashies/utils/units';
import { useT } from '@irdashies/i18n';
import { getClosingBarMarkers, getClosingBarWidth } from './closingBar';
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

  return (
    <RejoinIndicatorDisplay
      gap={gap}
      displayMode={config.displayMode}
      careGap={config.careGap}
    />
  );
};

export const RejoinIndicatorDisplay = ({
  gap,
  displayMode,
  careGap = getWidgetDefaultConfig('rejoin').careGap,
}: {
  gap: RejoinGap;
  displayMode?: RejoinIndicatorConfig['displayMode'];
  careGap?: number;
}) => {
  const t = useT('widgets/rejoin');
  const background =
    gap.status === 'clear'
      ? 'bg-green-700'
      : gap.status === 'caution'
        ? 'bg-amber-600'
        : 'bg-red-700';

  let label = t('state.hold');
  let detail = '';
  if (gap.status === 'clear') {
    label = t('state.clear');
    if (gap.seconds !== null)
      detail = t('gap', { seconds: gap.seconds.toFixed(1) });
  } else if ('cars' in gap) {
    label = t(
      gap.status === 'caution' ? 'carsInGap.caution' : 'carsInGap.hold',
      { count: gap.cars }
    );
    if (gap.seconds >= 0.05)
      detail = t('common:measure.seconds.short', {
        value: gap.seconds.toFixed(1),
      });
  }

  if (displayMode === 'closing-bar') {
    const width = `${getClosingBarWidth(gap, careGap)}%`;
    const markers = getClosingBarMarkers(gap, careGap);
    const clear = gap.status === 'clear';
    const lineColor = clear
      ? 'bg-green-500'
      : gap.status === 'caution'
        ? 'bg-amber-500'
        : 'bg-red-600';
    const readout = clear ? t('state.clear') : detail || t('state.hold');
    // Mirror the whole right rail so each tick stays aligned with its partner.
    const rail = (
      <div
        aria-hidden="true"
        className="relative h-2.5 flex-1 rounded-full bg-black/20 last:-scale-x-100"
      >
        <div className={`h-full rounded-full ${lineColor}`} style={{ width }} />
        {markers.map((position) => (
          <span
            className="absolute inset-y-0.5 w-0.5 rounded-full bg-white/80 shadow-[0_0_0_1px_rgb(0_0_0/0.45)]"
            key={position}
            style={{
              left: `clamp(2px, calc(${position}% - 1px), calc(100% - 4px))`,
            }}
          />
        ))}
      </div>
    );
    return (
      <div
        className="flex w-full items-center gap-1"
        role="img"
        aria-label={detail ? `${label}, ${detail}` : label}
      >
        {rail}
        <div className="w-14 shrink-0 rounded-full bg-black text-center text-sm leading-5 font-semibold text-white tabular-nums">
          {readout}
        </div>
        {rail}
      </div>
    );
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
