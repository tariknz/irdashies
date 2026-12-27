import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { shallow } from 'zustand/shallow';
import {
  useActiveSimulator,
  useChannelListener,
  useChannelSelector,
  useSessionBarSnapshot,
  useTrackLength,
  useTrackStateSelector,
  trackStateSelectors,
} from '@irdashies/context';
import { useWidgetVisibility } from '@irdashies/domain/widgetPresentation/useWidgetVisibility';
import { useWidgetConfig } from '@irdashies/domain/widgetInstance';
import type {
  CarConditionSnapshot,
  CarDynamicsSnapshot,
  CompactTelemetryWidgetConfig,
  CruiseOdometerConfig,
  DriverControlsSnapshot,
  StintHistoryConfig,
  TrackStateSnapshot,
  WidgetConfigMap,
} from '@irdashies/types';
import { useT, type Translate } from '@irdashies/i18n';
import { formatTime } from '@irdashies/utils/time';
import { groupStints, integrateDistance, mapGForce } from './logic';
import { useStintLaps } from './hooks/useStintLaps';

const emptyVisibility = {
  race: true,
  loneQualify: true,
  openQualify: true,
  practice: true,
  offlineTesting: true,
};

function useSettings<K extends keyof WidgetConfigMap>(id: K) {
  return useWidgetConfig(id);
}

/** A widget's title, looked up once per language and not on each reading. */
const useTitle = (t: Translate) => useMemo(() => t('title'), [t]);

function MetricFrame({
  config,
  title,
  children,
}: {
  config?: CompactTelemetryWidgetConfig;
  title: string;
  children: ReactNode;
}) {
  const isOnTrack = useTrackStateSelector(trackStateSelectors.isOnTrack);
  const visible = useWidgetVisibility(
    config?.sessionVisibility ?? emptyVisibility,
    !config?.showOnlyWhenOnTrack || !!isOnTrack
  );
  if (!visible) return null;
  return (
    <div
      className="h-full w-full overflow-hidden rounded border border-slate-600/60 bg-slate-900/(--bg-opacity) p-2 text-slate-100"
      style={{
        ['--bg-opacity' as string]: `${config?.background.opacity ?? 80}%`,
      }}
    >
      <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
        {title}
      </div>
      {children}
    </div>
  );
}

export function StintHistory() {
  const t = useT('widgets/stinthistory');
  const config = useSettings('stinthistory') as StintHistoryConfig | undefined;
  const laps = useStintLaps();
  const stints = useMemo(
    () => groupStints(laps).slice(-Math.max(1, config?.maxStints ?? 3)),
    [config?.maxStints, laps]
  );
  return (
    <MetricFrame config={config} title={t('title')}>
      <div className="space-y-1 text-xs">
        {stints.length === 0 && (
          <div className="text-slate-500">{t('empty')}</div>
        )}
        {stints.map((stint) => (
          <div
            className="grid grid-cols-5 gap-2"
            key={`${stint.sessionNum}-${stint.firstLap}-${stint.lastLap}`}
          >
            <span>
              {t('common:lap.range.short', {
                from: stint.firstLap,
                to: stint.lastLap,
              })}
            </span>
            <span>{formatTime(stint.duration, 'mixed')}</span>
            <span>{t('fuelUsed', { fuel: stint.fuelUsed.toFixed(1) })}</span>
            <span>{formatTime(stint.averageLap, 'mixed')}</span>
            <span>
              {t('common:measure.secondsPlusMinus', {
                value: stint.consistency.toFixed(2),
              })}
            </span>
          </div>
        ))}
      </div>
    </MetricFrame>
  );
}

const selectAcceleration = (snapshot: CarDynamicsSnapshot) => ({
  lateralAccel: snapshot.lateralAccel,
  longitudinalAccel: snapshot.longitudinalAccel,
});

export function FrictionCircle() {
  const t = useT('widgets/frictioncircle');
  const config = useSettings('frictioncircle');
  const acceleration = useChannelSelector(
    'car-dynamics.snapshot',
    selectAcceleration,
    { equality: shallow }
  );
  const sessionNum = useTrackStateSelector(trackStateSelectors.sessionNum);
  const g = mapGForce(
    acceleration?.lateralAccel,
    acceleration?.longitudinalAccel
  );
  const [peak, setPeak] = useState({ sessionNum, value: 0 });
  const sessionPeak = peak.sessionNum === sessionNum ? peak.value : 0;
  const peakBrake =
    g.longitudinal === null
      ? sessionPeak
      : Math.max(sessionPeak, -g.longitudinal);
  if (peak.sessionNum !== sessionNum || peak.value !== peakBrake) {
    setPeak({ sessionNum, value: peakBrake });
  }
  const peakText = peakBrake.toFixed(2);
  const title = useMemo(
    () => t('title', { peakBrake: peakText }),
    [t, peakText]
  );
  const x = Math.max(-2, Math.min(2, g.lateral ?? 0));
  const y = Math.max(-2, Math.min(2, g.longitudinal ?? 0));
  return (
    <MetricFrame config={config} title={title}>
      <div className="relative mx-auto aspect-square h-[calc(100%-18px)] max-w-full rounded-full border border-slate-500">
        <div className="absolute left-1/2 top-0 h-full border-l border-slate-600" />
        <div className="absolute left-0 top-1/2 w-full border-t border-slate-600" />
        {g.lateral !== null && g.longitudinal !== null && (
          <div
            className="absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-cyan-400"
            style={{ left: `${50 + x * 25}%`, top: `${50 - y * 25}%` }}
          />
        )}
      </div>
    </MetricFrame>
  );
}

const CORNER_KEYS = [
  'corner.frontLeft.short',
  'corner.frontRight.short',
  'corner.rearLeft.short',
  'corner.rearRight.short',
] as const;

function FourCorners({
  t,
  values,
  transform = (value) => value,
  suffix,
}: {
  /** The texts of the widget, which names the corners. */
  t: Translate;
  values?: readonly (number | null)[];
  transform?: (value: number) => number;
  suffix: string;
}) {
  const corners = useMemo(() => CORNER_KEYS.map((key) => t(key)), [t]);
  return (
    <div className="grid h-[calc(100%-18px)] grid-cols-2 gap-2">
      {corners.map((corner, index) => (
        <div
          className="rounded bg-slate-800/70 p-1 text-center"
          key={CORNER_KEYS[index]}
        >
          <div className="text-[10px] text-slate-500">{corner}</div>
          <div className="font-mono font-semibold">
            {Number.isFinite(values?.[index])
              ? `${transform(values?.[index] as number).toFixed(1)}${suffix}`
              : '—'}
          </div>
        </div>
      ))}
    </div>
  );
}

const selectBrakeLinePressure = (snapshot: CarDynamicsSnapshot) =>
  snapshot.brakeLinePressure;

const toPercent = (fraction: number) => fraction * 100;

const selectSuspensionDeflection = (snapshot: CarDynamicsSnapshot) =>
  snapshot.suspensionDeflection;

export function BrakePressure() {
  const t = useT('widgets/brakepressure');
  const title = useTitle(t);
  const config = useSettings('brakepressure');
  const pressure = useChannelSelector(
    'car-dynamics.snapshot',
    selectBrakeLinePressure,
    { equality: shallow }
  );
  const isLmu = useActiveSimulator() === 'lmu';
  return (
    <MetricFrame config={config} title={title}>
      {isLmu ? (
        <FourCorners t={t} values={pressure} transform={toPercent} suffix="%" />
      ) : (
        <FourCorners t={t} values={pressure} suffix="" />
      )}
    </MetricFrame>
  );
}

export function SuspensionPosition() {
  const t = useT('widgets/suspensionposition');
  const title = useTitle(t);
  const suffix = useMemo(() => ` ${t('common:unit.millimetre')}`, [t]);
  const config = useSettings('suspensionposition');
  const deflection = useChannelSelector(
    'car-dynamics.snapshot',
    selectSuspensionDeflection,
    { equality: shallow }
  );
  return (
    <MetricFrame config={config} title={title}>
      <FourCorners
        t={t}
        values={deflection}
        transform={(value) => value * 1000}
        suffix={suffix}
      />
    </MetricFrame>
  );
}

export function TrackClock() {
  const title = useTitle(useT('widgets/trackclock'));
  const config = useSettings('trackclock');
  const snapshot = useSessionBarSnapshot();
  const seconds = snapshot?.sessionTimeOfDay ?? null;
  const clock =
    seconds === null
      ? '—'
      : `${String(Math.floor(seconds / 3600) % 24).padStart(2, '0')}:${String(Math.floor(seconds / 60) % 60).padStart(2, '0')}:${String(Math.floor(seconds) % 60).padStart(2, '0')}`;
  return (
    <MetricFrame config={config} title={title}>
      <div className="text-center font-mono text-2xl font-bold">{clock}</div>
    </MetricFrame>
  );
}

const selectSteeringWheelAngle = (snapshot: DriverControlsSnapshot) =>
  snapshot.steeringWheelAngle;

const selectSteeringWheelAngleMax = (snapshot: CarConditionSnapshot) =>
  snapshot.steeringWheelAngleMax;

export function SteeringMeter() {
  const title = useTitle(useT('widgets/steeringmeter'));
  const config = useSettings('steeringmeter');
  const wheelAngle = useChannelSelector(
    'driver-controls.snapshot',
    selectSteeringWheelAngle
  );
  const max = useChannelSelector(
    'car-condition.snapshot',
    selectSteeringWheelAngleMax
  );
  const angle = wheelAngle === undefined ? undefined : -wheelAngle;
  const ratio =
    Number.isFinite(angle) && Number.isFinite(max) && max
      ? Math.max(-1, Math.min(1, (angle as number) / (max as number)))
      : null;
  return (
    <MetricFrame config={config} title={title}>
      <div className="relative mt-4 h-3 rounded bg-slate-700">
        <div className="absolute left-1/2 h-full border-l border-white" />
        {ratio !== null && (
          <div
            className="absolute top-[-4px] h-5 w-1 bg-cyan-400"
            style={{ left: `${50 + ratio * 50}%` }}
          />
        )}
      </div>
      <div className="mt-2 text-center font-mono">
        {angle === undefined ? '—' : `${((angle * 180) / Math.PI).toFixed(0)}°`}
        <span className="ml-2 text-slate-500">
          /{max === undefined ? '—' : `${((max * 180) / Math.PI).toFixed(0)}°`}
        </span>
      </div>
    </MetricFrame>
  );
}

const selectTrackState = (snapshot: TrackStateSnapshot) => snapshot;

const formatDistance = (meters: number, divisor: number) =>
  (meters / divisor).toFixed(2);

export function CruiseOdometer() {
  const t = useT('widgets/cruiseodometer');
  const config = useSettings('cruiseodometer') as
    CruiseOdometerConfig | undefined;
  const trackLength = useTrackLength();
  const divisor = config?.distanceUnit === 'mi' ? 1609.344 : 1000;
  const unit = config?.distanceUnit ?? 'km';
  const selectPosition = useCallback(
    (snapshot: TrackStateSnapshot) =>
      !Number.isFinite(trackLength) ||
      trackLength <= 0 ||
      snapshot.lapDistPct < 0
        ? null
        : formatDistance(snapshot.lapDistPct * trackLength, divisor),
    [divisor, trackLength]
  );
  const position = useTrackStateSelector(selectPosition);
  const [odometer, setOdometer] = useState(0);
  const distance = useRef(0);
  const previousTime = useRef<number | null>(null);
  useChannelListener(
    'track-state.snapshot',
    selectTrackState,
    ({ speed, sessionTime }) => {
      const previous = previousTime.current;
      previousTime.current = sessionTime;
      if (previous === null) return;
      if (sessionTime < previous) {
        distance.current = 0;
        setOdometer(0);
        return;
      }
      distance.current = integrateDistance(
        distance.current,
        speed,
        sessionTime - previous
      );
      if (
        formatDistance(distance.current, divisor) !==
        formatDistance(odometer, divisor)
      ) {
        setOdometer(distance.current);
      }
    }
  );
  return (
    <MetricFrame config={config} title={t('title')}>
      <div className="grid grid-cols-2 text-center">
        <div>
          <div className="text-xs text-slate-500">{t('odometer.track')}</div>
          <div className="font-mono text-lg">
            {position ?? '—'} {unit}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500">{t('odometer.trip')}</div>
          <div className="font-mono text-lg">
            {formatDistance(odometer, divisor)} {unit}
          </div>
        </div>
      </div>
    </MetricFrame>
  );
}
