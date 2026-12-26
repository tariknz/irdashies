import { useMemo } from 'react';
import { shallow } from 'zustand/shallow';
import {
  CloudRainIcon,
  DropIcon,
  SunIcon,
  WindIcon,
} from '@phosphor-icons/react';
import { useT, type Translate } from '@irdashies/i18n';
import { simValueKey } from '../../../locales/valueKey';
import { useSessionBarSelector, useSessionStore } from '@irdashies/context';
import type { SessionBarSnapshot } from '@irdashies/types';
import { RAIN_STOP, type WeatherSample } from './weatherChange';
import { BroadcastEnter } from '../shared/Broadcast/BroadcastEnter';
import { useWeatherPopup, type WeatherPopup } from './hooks/useWeatherPopup';
import { useTrackRubberedState } from '@irdashies/domain/weather/useTrackRubberedState';

/** By iRacing's TrackWetness; 0 is unknown. */
const WETNESS_KEYS = [
  undefined,
  'common:trackWetness.dry',
  'common:trackWetness.mostlyDry',
  'common:trackWetness.veryLightlyWet',
  'common:trackWetness.lightlyWet',
  'common:trackWetness.moderatelyWet',
  'common:trackWetness.veryWet',
  'common:trackWetness.extremelyWet',
];

const selectWeather = (s: SessionBarSnapshot) =>
  [
    s.trackWetness,
    s.precipitation,
    s.trackTemp,
    s.airTemp,
    s.windVelocity,
    s.displayUnits,
  ] as const;

const round = (n?: number) => (n === undefined ? undefined : Math.round(n));

const useWeatherSample = () => {
  const data = useSessionBarSelector(selectWeather, { equality: shallow });
  const [wetness, precipitation, trackTempRaw, airTempRaw, wind, units] =
    data ?? [];
  const hasData = data !== undefined;
  // Rounded temps keep tiny telemetry drift from rebuilding the sample.
  const trackTemp = round(trackTempRaw);
  const airTemp = round(airTempRaw);
  const sample = useMemo<WeatherSample | undefined>(
    () =>
      hasData
        ? {
            wetness: wetness ?? 0,
            precipitation: precipitation ?? 0,
            trackTemp,
            airTemp,
            windSpeed: wind,
          }
        : undefined,
    [hasData, wetness, precipitation, trackTemp, airTemp, wind]
  );
  return { sample, metric: units !== 0 };
};

const temp = (t: Translate, c: number | undefined, metric: boolean) =>
  c === undefined
    ? '-'
    : metric
      ? t('common:measure.celsius', { value: c })
      : t('common:measure.fahrenheit', { value: Math.round((c * 9) / 5 + 32) });

const wind = (t: Translate, ms: number | undefined, metric: boolean) =>
  ms === undefined
    ? '-'
    : metric
      ? t('common:measure.kilometresPerHour', { value: Math.round(ms * 3.6) })
      : t('common:measure.milesPerHour', { value: Math.round(ms * 2.237) });

/** Sun turns, rain falls, a wet track pulses. */
const WeatherIcon = ({ sample }: { sample: WeatherSample }) => {
  if (sample.precipitation > RAIN_STOP) {
    return (
      <span className="relative inline-block h-12 w-12">
        <CloudRainIcon size={48} weight="fill" className="text-sky-300" />
        {[0, 1, 2, 3].map((i) => (
          <span
            key={i}
            className="absolute top-8 h-2 w-0.5 rounded-full bg-sky-300"
            style={{
              left: 10 + i * 9,
              animation: `broadcast-rain 0.8s linear ${i * 0.2}s infinite`,
            }}
          />
        ))}
      </span>
    );
  }
  if (sample.wetness >= 3) {
    return (
      <DropIcon
        size={48}
        weight="fill"
        className="animate-pulse text-sky-400"
      />
    );
  }
  return (
    <SunIcon
      size={48}
      weight="fill"
      className="animate-[spin_12s_linear_infinite] text-amber-300"
    />
  );
};

const Stat = ({ label, value }: { label: string; value: string }) => (
  <div>
    <div className="text-xs text-white/50">{label}</div>
    <div className="font-bold">{value}</div>
  </div>
);

export const WeatherCard = ({
  intervalMinutes,
  showSeconds,
}: {
  intervalMinutes: number;
  showSeconds: number;
}) => {
  const { sample, metric } = useWeatherSample();
  const rubber = useTrackRubberedState();
  const sessionId = useSessionStore(
    (state) => state.session?.WeekendInfo?.SubSessionID
  );
  const popup = useWeatherPopup(
    sample,
    intervalMinutes,
    showSeconds,
    sessionId
  );
  if (!popup || !sample) return null;

  return (
    <WeatherView
      popup={popup}
      sample={sample}
      metric={metric}
      rubber={rubber}
    />
  );
};

/** The weather card drawn from what it is handed (the settings preview too). */
export const WeatherView = ({
  popup,
  sample,
  metric,
  rubber,
}: {
  popup: WeatherPopup;
  sample: WeatherSample;
  metric: boolean;
  /** The simulator's own word. */
  rubber?: string;
}) => {
  const t = useT('widgets/broadcastweather');
  const wetnessKey = WETNESS_KEYS[sample.wetness];
  return (
    <BroadcastEnter
      id={popup.id}
      className="overflow-hidden rounded-sm bg-slate-950/(--bg-opacity) text-white"
    >
      <div className="flex justify-between bg-linear-to-r from-sky-700 to-slate-900 px-2 py-0.5 font-bold italic uppercase">
        <span>{t('card.title')}</span>
        <span className="text-cyan-300">{t(`headline.${popup.headline}`)}</span>
      </div>
      <div className="flex items-center gap-3 px-2 py-2 uppercase">
        <WeatherIcon sample={sample} />
        <div className="grid flex-1 grid-cols-3 gap-x-3 gap-y-1 text-sm tabular-nums">
          <Stat label={t('card.air')} value={temp(t, sample.airTemp, metric)} />
          <Stat
            label={t('card.track')}
            value={temp(t, sample.trackTemp, metric)}
          />
          <Stat
            label={t('card.rain')}
            value={`${Math.round(sample.precipitation * 100)}%`}
          />
          <div className="col-span-2">
            <Stat
              label={t('card.surface')}
              value={wetnessKey ? t(wetnessKey) : '-'}
            />
          </div>
          <div className="flex items-end gap-1">
            <WindIcon size={14} className="mb-0.5 text-white/50" />
            <span className="font-bold">
              {wind(t, sample.windSpeed, metric)}
            </span>
          </div>
          {rubber && (
            <div className="col-span-3">
              <Stat
                label={t('card.rubber')}
                value={t(`common:trackRubber.${simValueKey(rubber)}`, {
                  defaultValue: rubber,
                })}
              />
            </div>
          )}
        </div>
      </div>
    </BroadcastEnter>
  );
};
