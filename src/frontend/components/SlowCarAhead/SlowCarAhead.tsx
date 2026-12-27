import {
  getSlowCarAheadBarWidth,
  useSlowCarAhead,
} from './hooks/useSlowCarAhead';
import { SlowCarAheadConfig } from '@irdashies/types';
import { useSlowCarAheadSettings } from './hooks/useSlowCarAheadSettings';
import { useDrivingState } from '@irdashies/context';
import { useWidgetVisibility } from '@irdashies/domain/widgetPresentation/useWidgetVisibility';

export const SlowCarAhead = () => {
  const slowCarAhead = useSlowCarAhead();
  const settings = useSlowCarAheadSettings();
  const { isDriving } = useDrivingState();
  const visible = useWidgetVisibility(
    settings.sessionVisibility,
    !settings.showOnlyWhenOnTrack || isDriving
  );

  if (!visible) {
    return null;
  }

  if (slowCarAhead === null) {
    return null;
  }

  return (
    <SlowCarAheadDisplay
      isOffTrack={slowCarAhead.isOffTrack}
      isStopped={slowCarAhead.isStopped}
      distance={slowCarAhead.distance}
      settings={settings}
    />
  );
};

export const SlowCarAheadDisplay = ({
  isOffTrack,
  isStopped,
  distance,
  settings,
}: {
  isOffTrack: boolean;
  isStopped: boolean;
  distance: number;
  settings: SlowCarAheadConfig;
}) => {
  let lineColor: string;
  if (isOffTrack) {
    lineColor = 'bg-green-500';
  } else if (isStopped) {
    lineColor = 'bg-red-700';
  } else {
    lineColor = 'bg-amber-500';
  }

  const lineWidthPct = getSlowCarAheadBarWidth(distance, settings.maxDistance);

  return (
    <div className="flex flex-row items-center justify-center gap-1">
      <div
        className="w-full grid"
        style={{ height: `${settings.barThickness}px` }}
      >
        <div className={`col-start-1 row-start-1 bg-black/20 rounded-full`} />
        <div
          id="left-line"
          className={`col-start-1 row-start-1 ${lineColor} rounded-full`}
          style={{ width: `${lineWidthPct}%` }}
        />
      </div>
      <div className="bg-black px-2 rounded-full">
        <div className="text-base tabular-nums text-center min-w-[3ch]">
          {Math.round(distance)}
        </div>
      </div>
      <div
        className="w-full grid"
        style={{ height: `${settings.barThickness}px` }}
      >
        <div className={`col-start-1 row-start-1 bg-black/20 rounded-full`} />
        <div
          id="right-line"
          className={`col-start-1 row-start-1 ${lineColor} justify-self-end rounded-full`}
          style={{ width: `${lineWidthPct}%` }}
        />
      </div>
    </div>
  );
};
