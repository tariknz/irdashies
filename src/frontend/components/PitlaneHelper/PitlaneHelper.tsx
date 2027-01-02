import { useMemo } from 'react';
import { useT } from '@irdashies/i18n';
import { usePitlaneHelperSettings } from './hooks/usePitlaneHelperSettings';
import { usePitlaneHelperView } from './hooks/usePitlaneHelperView';
import { useWidgetVisibility } from '@irdashies/domain/widgetPresentation/useWidgetVisibility';
import type { PitSpeedResult } from './hooks/usePitSpeed';
import type { PitboxPositionResult } from './hooks/usePitboxPosition';
import type { PitLimiterWarningResult } from './hooks/usePitLimiterWarning';
import type { PitlaneTrafficResult } from './hooks/usePitlaneTraffic';
import type { PitlaneHelperWidgetSettings } from '@irdashies/types';
import { PitCountdownBar } from './components/PitCountdownBar';
import { PitExitInputs } from './components/PitExitInputs';
import { PitSpeedBar } from './components/PitSpeedBar';

/** This widget redraws with the car's speed, so its words are looked up once. */
const usePitlaneText = () => {
  const t = useT('widgets/pitlanehelper');
  return useMemo(
    () => ({
      kph: t('common:unit.kilometresPerHour'),
      mph: t('common:unit.milesPerHour'),
      limiter: t('speed.limiter.short'),
      pitEntry: t('countdown.pitEntry'),
      pitbox: t('countdown.pitbox'),
      pastBox: t('countdown.pastBox'),
      pitExit: t('countdown.pitExit'),
      atPitbox: t('countdown.atPitbox'),
      enteringPitLane: t('countdown.enteringPitLane'),
      earlyPitbox: t('warning.earlyPitbox'),
    }),
    [t]
  );
};

// Calculate color for countdown bars based on distance
const getCountdownColor = (distance: number, maxDistance: number): string => {
  const percent = (distance / maxDistance) * 100;
  if (percent > 50) return 'rgb(34, 197, 94)'; // green-500 - Far
  if (percent > 25) return 'rgb(234, 179, 8)'; // yellow-500 - Medium
  return 'rgb(59, 130, 246)'; // blue-500 - Close
};

export const PitlaneHelper = () => {
  const config = usePitlaneHelperSettings();
  const { isVisible, ...view } = usePitlaneHelperView(config);
  const visible = useWidgetVisibility(config?.sessionVisibility, isVisible);

  if (!visible) return null;

  return <PitlaneHelperBody {...view} config={config} />;
};

interface PitlaneHelperBodyProps {
  speed: PitSpeedResult;
  position: PitboxPositionResult;
  config: PitlaneHelperWidgetSettings['config'];
  displayKph: boolean;
  onPitRoad: boolean;
  inBlendZone: boolean;
  limiterWarning: PitLimiterWarningResult;
  shouldShowInputs: boolean | undefined;
  showEarlyPitboxWarning: boolean;
  traffic: PitlaneTrafficResult;
}

export const PitlaneHelperBody = ({
  speed,
  position,
  config,
  displayKph,
  onPitRoad,
  inBlendZone,
  limiterWarning,
  shouldShowInputs,
  showEarlyPitboxWarning,
  traffic,
}: PitlaneHelperBodyProps) => {
  const t = useT('widgets/pitlanehelper');
  const text = usePitlaneText();
  const limit = (displayKph ? speed.limitKph : speed.limitMph).toFixed(0);
  const limitText = useMemo(
    () => t('speed.limit.short', { limit }),
    [t, limit]
  );
  const { carsAhead, carsBehind } = traffic;
  const trafficText = useMemo(
    () => t('traffic', { carsAhead, carsBehind }),
    [t, carsAhead, carsBehind]
  );
  return (
    <div className="flex flex-col h-full">
      <div
        className="flex flex-1 min-h-0 flex-col gap-2 p-2 text-white font-medium rounded-t bg-slate-800/(--bg-opacity)"
        style={{
          ['--bg-opacity' as string]: `${config.background.opacity ?? 0}%`,
        }}
      >
        {config.showSpeedSummary && (
          <div
            className={[
              'flex gap-2 w-full',
              config.speedBarOrientation == 'vertical'
                ? 'flex-row'
                : 'flex-col',
            ].join(' ')}
          >
            <div
              className={[
                'flex flex-col flex-2 items-center justify-center p-2 rounded transition-all text-center w-full h-full ',
                speed.isSeverelyOver
                  ? 'bg-red-600 animate-pulse'
                  : speed.isSpeeding
                    ? 'bg-red-600/50'
                    : '',
              ].join(' ')}
            >
              {config.showSpeedDelta && speed.hasLimit && (
                <>
                  <div
                    className={[
                      'text-2xl font-bold leading-none transition-colors tabular-nums',
                      speed.isSeverelyOver || speed.isSpeeding
                        ? 'text-white'
                        : speed.colorClass,
                    ].join(' ')}
                  >
                    <div className="text-[1.4em]">
                      {speed.deltaKph > 0 ? '+' : ''}
                      {displayKph
                        ? speed.deltaKph.toFixed(1)
                        : speed.deltaMph.toFixed(1)}
                    </div>
                  </div>
                  <div className="text-xs text-slate-400">
                    {displayKph ? text.kph : text.mph}
                  </div>
                </>
              )}
              {config.speedLimitStyle === 'text' && speed.hasLimit && (
                <div className="text-lg text-slate-300 flex items-center justify-center">
                  {limitText}
                </div>
              )}
              {config.speedLimitStyle === 'european' && speed.hasLimit && (
                <div className="text-3xl font-bold text-slate-800 m-2 w-[2.5em] h-[2.5em] bg-white border-3 border-red-500 rounded-full flex items-center justify-center">
                  <div className="-translate-y-[0.05em] text-[1.4em]">
                    {limit}
                  </div>
                </div>
              )}
              {config.speedLimitStyle === 'american' && speed.hasLimit && (
                <div className="font-bold text-3xl text-slate-800 m-2 w-[2.5em] h-[2.5em] bg-white border-3 border-black rounded-lg flex flex-col items-center justify-center">
                  <div className="text-[0.6em] font-semibold tracking-tight leading-none">
                    {text.limiter}
                  </div>
                  <div className="text-[1.25em]">{limit}</div>
                </div>
              )}
            </div>
          </div>
        )}

        {(config.showProgressBar ||
          (config.showSpeedBar && speed.hasLimit)) && (
          <div
            className={`flex gap-3 w-full h-full flex-2 ${
              config.showSpeedBar &&
              config.showProgressBar &&
              config.progressBarOrientation === 'vertical' &&
              config.speedBarOrientation === 'vertical'
                ? 'flex-row'
                : 'flex-col'
            }`}
          >
            {config.showSpeedBar && speed.hasLimit && (
              <div
                className={`h-full ${
                  config.progressBarOrientation === 'vertical' &&
                  config.speedBarOrientation === 'vertical'
                    ? 'flex-1'
                    : config.speedBarOrientation === 'vertical'
                      ? 'w-full flex-2'
                      : 'w-full flex-1'
                }`}
              >
                <PitSpeedBar
                  speed={displayKph ? speed.speedKph : speed.speedMph}
                  limit={displayKph ? speed.limitKph : speed.limitMph}
                  orientation={config.speedBarOrientation}
                />
              </div>
            )}

            {config.showProgressBar && (
              <div
                className={`flex gap-3 h-full ${
                  config.progressBarOrientation === 'vertical' &&
                  config.speedBarOrientation === 'vertical'
                    ? config.showPastPitBox && position.distanceToPit <= -5
                      ? 'flex-2 flex-row'
                      : 'flex-1 flex-row'
                    : config.progressBarOrientation === 'vertical'
                      ? 'w-full flex-col flex-2'
                      : 'w-full flex-col flex-1'
                }`}
              >
                {!onPitRoad &&
                  position.distanceToPitEntry > 0 &&
                  position.distanceToPitEntry <= config.approachDistance && (
                    <PitCountdownBar
                      distance={position.distanceToPitEntry}
                      maxDistance={config.approachDistance}
                      orientation={config.progressBarOrientation}
                      color={getCountdownColor(
                        position.distanceToPitEntry,
                        config.approachDistance
                      )}
                      targetName={text.pitEntry}
                    />
                  )}

                {onPitRoad &&
                  (position.distanceToPit >= 0 ||
                    (config.showPastPitBox && position.distanceToPit < 0)) && (
                    <PitCountdownBar
                      distance={Math.abs(position.distanceToPit)}
                      maxDistance={100}
                      orientation={config.progressBarOrientation}
                      color={
                        position.distanceToPit > 0
                          ? getCountdownColor(position.distanceToPit, 100)
                          : 'rgb(34, 197, 94)'
                      }
                      targetName={
                        position.distanceToPit > 0 ? text.pitbox : text.pastBox
                      }
                    />
                  )}

                {onPitRoad &&
                  position.distanceToPit < -5 &&
                  position.distanceToPitExit > 0 &&
                  position.distanceToPitExit <= 150 && (
                    <PitCountdownBar
                      distance={position.distanceToPitExit}
                      maxDistance={150}
                      orientation={config.progressBarOrientation}
                      color={getCountdownColor(position.distanceToPitExit, 150)}
                      targetName={text.pitExit}
                    />
                  )}
              </div>
            )}
          </div>
        )}

        {config.showPitExitInputs && (
          <div className="flex gap-3 w-full flex-1">
            {shouldShowInputs && (
              <PitExitInputs
                showThrottle={config.pitExitInputs?.throttle}
                showClutch={config.pitExitInputs?.clutch}
              />
            )}
          </div>
        )}
      </div>

      {((onPitRoad && Math.abs(position.distanceToPit) < 5) ||
        (inBlendZone && position.distanceToPitEntry === 0) ||
        limiterWarning.showWarning ||
        showEarlyPitboxWarning ||
        (config.showPitlaneTraffic && traffic.totalCars > 0)) && (
        <div
          className="flex flex-col gap-2 p-2 rounded-b bg-slate-800/(--bg-opacity)"
          style={{
            ['--bg-opacity' as string]: `${config.background?.opacity ?? 0}%`,
          }}
        >
          {onPitRoad && Math.abs(position.distanceToPit) < 5 && (
            <div className="text-center text-xs font-bold py-1 px-2 bg-green-600 rounded">
              {text.atPitbox}
            </div>
          )}

          {inBlendZone && position.distanceToPitEntry === 0 && (
            <div className="text-center text-xs font-bold py-1 px-2 bg-amber-600 rounded">
              {text.enteringPitLane}
            </div>
          )}

          {limiterWarning.showWarning && (
            <div
              className={[
                'text-center text-xs font-bold py-1 px-2 rounded',
                limiterWarning.isTeamRaceWarning
                  ? 'bg-red-700 animate-pulse'
                  : 'bg-red-600',
              ].join(' ')}
            >
              {limiterWarning.warningText}
            </div>
          )}

          {showEarlyPitboxWarning && (
            <div className="bg-amber-600 text-center text-xs font-bold py-1 px-2 rounded">
              {text.earlyPitbox}
            </div>
          )}

          {config.showPitlaneTraffic && traffic.totalCars > 0 && (
            <div className="bg-blue-700 text-center text-xs py-1 px-2 rounded">
              {trafficText}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
