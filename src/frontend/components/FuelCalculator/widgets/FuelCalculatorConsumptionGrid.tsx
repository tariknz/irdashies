import React from 'react';
import { useT } from '@irdashies/i18n';
import { useFuelProjectionSnapshot } from '@irdashies/context';
import { fuelDisplayValue } from '@irdashies/domain/units/fuel';
import type { FuelCalculation, FuelCalculatorSettings } from '../types';

interface FuelCalculatorWidgetProps {
  fuelData: FuelCalculation | null;
  liveFuelData?: FuelCalculation | null;
  liveFuelLevel?: number;
  displayData: FuelCalculation | null | undefined;
  fuelUnits?: 'L' | 'gal';
  settings?: FuelCalculatorSettings;
  widgetId?: string;
  predictiveUsage?: number;
  customStyles?: {
    fontSize?: number;
    labelFontSize?: number;
    valueFontSize?: number;
    barFontSize?: number;
    height?: number;
  };
  compactMode?: 'off' | 'compact' | 'ultra';
}

export const FuelCalculatorConsumptionGrid: React.FC<
  FuelCalculatorWidgetProps
> = ({
  fuelData,
  displayData,
  fuelUnits = 'L',
  settings,
  widgetId,
  customStyles,
  compactMode,
  predictiveUsage,
  liveFuelData,
  liveFuelLevel,
}) => {
  const t = useT('widgets/fuel');
  const projection = useFuelProjectionSnapshot();
  const sessionType = projection?.sessionType;

  const widgetStyle =
    customStyles || (widgetId && settings?.widgetStyles?.[widgetId]) || {};

  const labelFontSize = widgetStyle.labelFontSize
    ? `${widgetStyle.labelFontSize}px`
    : widgetStyle.fontSize
      ? `${widgetStyle.fontSize}px`
      : '10px';
  const valueFontSize = widgetStyle.valueFontSize
    ? `${widgetStyle.valueFontSize}px`
    : widgetStyle.fontSize
      ? `${widgetStyle.fontSize}px`
      : '12px';

  const containerStyle: React.CSSProperties = {
    ...(customStyles ||
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ((widgetId && settings?.widgetStyles?.[widgetId]) as any) ||
      {}),
  };

  const isTesting =
    sessionType === 'Offline Testing' || sessionType === 'Practice';
  const rangeOnly = liveFuelData?.rangeOnly || displayData?.rangeOnly;
  const isRace = sessionType === 'Race';

  const frozenLapsRemaining = displayData?.lapsRemaining || 0;
  const currentLap = displayData?.currentLap || 0;
  const frozenFuelLevel = displayData?.fuelLevel ?? 0;

  const avg = displayData?.avgLaps || displayData?.avg10Laps || 0;
  const max = displayData?.maxLapUsage || 0;
  const last = displayData?.lastLapUsage || 0;
  const min = displayData?.minLapUsage || 0;
  const qual = displayData?.maxQualify || 0;
  const currentUsage = predictiveUsage ?? displayData?.projectedLapUsage ?? 0;
  const retainedUsage = displayData?.projectedLapUsage ?? currentUsage;
  const tankCapacity = fuelData?.fuelTankCapacity ?? 0;
  const frozenPitWindowOpen = displayData?.pitWindowOpen ?? currentLap;

  const calcCol = (
    usage: number,
    contextLapsRemaining: number,
    contextFuelLevel: number,
    contextCurrentLap: number,
    contextPitWindowOpen: number
  ) => {
    if (usage <= 0)
      return {
        laps: NaN,
        refuel: 0,
        fitsInTank: true,
        isValid: false,
        hideRefuel: true,
      };

    const laps = contextFuelLevel / usage;

    const fuelNeeded = contextLapsRemaining * usage;
    const balance = contextFuelLevel - fuelNeeded;

    // Fuel to add is the actionable pit-stop amount. A positive finish
    // balance means no refuel is required; a deficit becomes a positive add.
    const refuelValue = Math.max(0, -balance);
    const lapsUntilPit = Math.max(0, contextPitWindowOpen - contextCurrentLap);
    const fuelAtPit = Math.max(0, contextFuelLevel - lapsUntilPit * usage);
    const fitsInTank =
      tankCapacity <= 0 || fuelAtPit + refuelValue <= tankCapacity;

    if (isTesting) {
      return {
        laps,
        refuel: 0,
        fitsInTank: true,
        isValid: true,
        hideRefuel: true,
      };
    }

    return {
      laps,
      refuel: refuelValue,
      fitsInTank,
      isValid: true,
      hideRefuel: false,
    };
  };

  const liveLapsRemaining = liveFuelData?.lapsRemaining ?? frozenLapsRemaining;
  const dataLiveFuelLevel = liveFuelLevel || frozenFuelLevel;

  const frozenColumn = (usage: number) =>
    calcCol(
      usage,
      frozenLapsRemaining,
      frozenFuelLevel,
      currentLap,
      frozenPitWindowOpen
    );
  const avgData = frozenColumn(avg);
  const maxData = frozenColumn(max);
  const avg10Data = frozenColumn(displayData?.avg10Laps || 0);
  const lastData = frozenColumn(last);
  const minData = frozenColumn(min);
  const qualData = frozenColumn(qual);

  const currentData = calcCol(
    currentUsage,
    liveLapsRemaining,
    dataLiveFuelLevel,
    liveFuelData?.currentLap ?? currentLap,
    liveFuelData?.pitWindowOpen ?? frozenPitWindowOpen
  );
  if (!fuelData) return null;

  if (settings && settings.showConsumption === false) return null;

  const showAvg = settings ? settings.show3LapAvg : true;
  const showAvg10 = settings ? settings.show10LapAvg : true;
  const showMax = settings ? settings.showMax : true;
  const showLast = settings ? settings.showLastLap : true;
  const showCurrent = settings ? settings.showCurrentLap : true;
  const showMin = settings ? settings.showMin : false; // Default off for compact modern layout unless enabled

  const fmt = (num: number, isValid: boolean) =>
    isValid ? num.toFixed(2) : '--';
  const fmtFuel = (liters: number, isValid = true) =>
    isValid ? fuelDisplayValue(liters, fuelUnits).toFixed(2) : '--';
  const formatFuelToAdd = (data: {
    refuel: number;
    isValid: boolean;
    hideRefuel?: boolean;
  }) => {
    if (rangeOnly || !data.isValid || data.hideRefuel) return '--';
    return `+${fmtFuel(data.refuel)}`;
  };

  const getFuelToAddClass = (data: {
    fitsInTank: boolean;
    isValid: boolean;
  }) => {
    if (rangeOnly || !data.isValid) return 'text-slate-300';
    return data.fitsInTank ? 'text-emerald-400' : 'text-red-400';
  };

  const rowPadding = compactMode === 'ultra' ? '' : 'px-1 py-px';
  const headerPadding =
    compactMode === 'ultra'
      ? 'px-1'
      : compactMode === 'compact'
        ? 'px-1 py-0.5'
        : 'px-1 py-1';
  const gridPadding =
    compactMode === 'ultra' ? '' : compactMode === 'compact' ? 'px-1' : 'px-2';
  const rowGap = '';
  const rowCls = 'col-span-4 grid grid-cols-subgrid';
  const recommendedRowCls = `${rowCls} bg-slate-700/50`;
  const actionCellCls = rowPadding;
  const avg10 = displayData?.avg10Laps || 0;
  const pitWindowOpen = frozenPitWindowOpen;
  const pitWindowClose = displayData?.pitWindowClose ?? 0;
  const hasStrategy =
    !rangeOnly && isRace && avg > 0 && !displayData?.energyUnverified;

  const showVirtualEnergy =
    (settings?.showVirtualEnergy ?? true) && !!displayData?.isEnergyLimited;
  const veLevel = displayData?.virtualEnergy;
  const vePerLap = displayData?.avgVirtualEnergyPerLap ?? 0;
  const veLaps = displayData?.lapsWithEnergy;
  const veToAdd =
    rangeOnly || isTesting || vePerLap <= 0
      ? undefined
      : displayData?.energyToAdd;
  const veBudget = displayData?.maxVirtualEnergy ?? 100;
  const currentRatio =
    liveFuelData?.currentFuelRatio ?? displayData?.currentFuelRatio;
  const recommendedRatio = displayData?.recommendedFuelRatio;
  const ratioMatches =
    currentRatio !== undefined &&
    recommendedRatio !== undefined &&
    Math.abs(currentRatio - recommendedRatio) < 0.02;
  // `fuelToAdd` is planned at pit-window close. Use the producer's fuel level
  // at that stop; the display transform rewrites `lapsWithFuel`, so deriving
  // consumption from it would lose the trend-adjusted basis.
  const plannedStopUsage =
    displayData?.lapsWithFuel && displayData.lapsWithFuel > 0
      ? frozenFuelLevel / displayData.lapsWithFuel
      : avg || retainedUsage;
  const fuelAtPlannedStop =
    displayData?.plannedStopFuel ??
    Math.max(
      0,
      frozenFuelLevel -
        Math.max(0, pitWindowClose - currentLap) * plannedStopUsage
    );
  const pitWindowStart = Math.ceil(pitWindowOpen);
  const pitWindowEnd = Math.floor(pitWindowClose);
  const pitWindowLabel = !hasStrategy
    ? '--'
    : pitWindowStart === pitWindowEnd
      ? t('common:lap.number.short', { lap: pitWindowStart })
      : t('common:lap.range.short', {
          from: pitWindowStart,
          to: pitWindowEnd,
        });
  const isPitWindowOpen =
    hasStrategy && currentLap >= pitWindowStart && currentLap <= pitWindowEnd;
  const isPastPitWindow = hasStrategy && currentLap > pitWindowEnd;
  const pitWindowStatus = !hasStrategy
    ? t('consumptionGrid.pitWindow.short')
    : isPastPitWindow
      ? t('consumptionGrid.pitNow.short')
      : isPitWindowOpen
        ? t('consumptionGrid.windowOpen.short')
        : t('consumptionGrid.windowOpens.short');
  const pitWindowStatusClass = isPastPitWindow
    ? 'text-red-400'
    : isPitWindowOpen
      ? 'text-emerald-400'
      : 'text-amber-300';

  return (
    <div
      style={containerStyle}
      className={`grid w-full grid-cols-[max-content_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.15fr)] select-none overflow-hidden ${gridPadding} ${rowGap}`}
    >
      <div
        className="col-span-4 flex items-center justify-between pb-1 text-slate-500 font-semibold tracking-wide uppercase"
        style={{ fontSize: labelFontSize }}
      >
        <span>
          {(displayData?.totalLaps ?? 0) > 0
            ? t('consumptionGrid.raceLapOfTotal', {
                lap: currentLap,
                total: displayData?.totalLaps.toFixed(0),
              })
            : t('consumptionGrid.raceLap', { lap: currentLap })}
        </span>
        <span>
          {showVirtualEnergy && veLevel !== undefined
            ? t('consumptionGrid.fuelAndEnergy', {
                fuel: fmtFuel(frozenFuelLevel),
                energy: veLevel.toFixed(0),
              })
            : t('consumptionGrid.fuel', { fuel: fmtFuel(frozenFuelLevel) })}
        </span>
      </div>
      <div className="col-span-4 mt-0.5 grid grid-cols-subgrid bg-slate-900/30">
        <div aria-hidden="true" />
        <div
          className={`font-bold text-slate-400 flex justify-center items-center leading-none ${headerPadding}`}
          style={{ fontSize: labelFontSize }}
        >
          {t('consumptionGrid.header.usePerLap.short')}
        </div>
        <div
          className={`font-bold text-slate-400 flex justify-center items-center leading-none ${headerPadding}`}
          style={{ fontSize: labelFontSize }}
        >
          {t('consumptionGrid.header.laps.short')}
        </div>
        <div
          className={`font-bold text-slate-400 flex justify-center items-center leading-none ${headerPadding}`}
          style={{ fontSize: labelFontSize }}
        >
          {t('consumptionGrid.header.toAdd.short')}
        </div>
      </div>

      {(() => {
        const defaultOrder = [
          'curr',
          'avg',
          'max',
          'min',
          'last',
          'avg10',
          'qual',
        ];
        const savedOrder = settings?.consumptionGridOrder || defaultOrder;
        const order = [...savedOrder];

        const renderRow = (type: string) => {
          switch (type) {
            case 'curr':
              if (!showCurrent) return null;
              return (
                <div key="curr" className={rowCls}>
                  <div
                    className={`text-slate-400 ${rowPadding}`}
                    style={{ fontSize: labelFontSize }}
                  >
                    {t('consumptionGrid.estimate.short')}
                  </div>
                  <div
                    className={`text-slate-300 text-center ${rowPadding}`}
                    style={{ fontSize: valueFontSize }}
                  >
                    {currentUsage > 0 ? fmtFuel(currentUsage) : '--'}
                  </div>
                  <div
                    className={`text-slate-300 text-center ${rowPadding}`}
                    style={{ fontSize: valueFontSize }}
                  >
                    {fmt(currentData.laps, isFinite(currentData.laps))}
                  </div>
                  <div
                    className={`${getFuelToAddClass(currentData)} text-center ${actionCellCls}`}
                    style={{ fontSize: valueFontSize }}
                  >
                    {formatFuelToAdd(currentData)}
                  </div>
                </div>
              );
            case 'avg': {
              if (!showAvg) return null;
              const avgLabel = t('consumptionGrid.row.average.short', {
                laps: settings?.avgLapsCount || 3,
              });
              return (
                <div key="avg" className={recommendedRowCls}>
                  <div
                    className={`text-white font-semibold ${rowPadding}`}
                    style={{ fontSize: labelFontSize }}
                  >
                    {avgLabel}
                  </div>
                  <div
                    className={`text-white text-center ${rowPadding} font-bold`}
                    style={{ fontSize: valueFontSize }}
                  >
                    {fmtFuel(avg)}
                  </div>
                  <div
                    className={`text-white text-center ${rowPadding} font-bold`}
                    style={{ fontSize: valueFontSize }}
                  >
                    {fmt(avgData.laps, isFinite(avgData.laps))}
                  </div>
                  <div
                    className={`${getFuelToAddClass(avgData)} text-center ${actionCellCls} font-bold`}
                    style={{ fontSize: valueFontSize }}
                  >
                    {formatFuelToAdd(avgData)}
                  </div>
                </div>
              );
            }
            case 'avg10':
              if (!showAvg10 || avg10 <= 0) return null;
              return (
                <div key="avg10" className={rowCls}>
                  <div
                    className={`text-slate-400 ${rowPadding}`}
                    style={{ fontSize: labelFontSize }}
                  >
                    {t('consumptionGrid.row.average10.short')}
                  </div>
                  <div
                    className={`text-slate-300 text-center ${rowPadding}`}
                    style={{ fontSize: valueFontSize }}
                  >
                    {fmtFuel(avg10)}
                  </div>
                  <div
                    className={`text-slate-300 text-center ${rowPadding}`}
                    style={{ fontSize: valueFontSize }}
                  >
                    {fmt(avg10Data.laps, isFinite(avg10Data.laps))}
                  </div>
                  <div
                    className={`${getFuelToAddClass(avg10Data)} text-center ${actionCellCls}`}
                    style={{ fontSize: valueFontSize }}
                  >
                    {formatFuelToAdd(avg10Data)}
                  </div>
                </div>
              );
            case 'max':
              if (!showMax) return null;
              return (
                <div key="max" className={rowCls}>
                  <div
                    className={`text-slate-400 ${rowPadding}`}
                    style={{ fontSize: labelFontSize }}
                  >
                    {t('consumptionGrid.row.max.short')}
                  </div>
                  <div
                    className={`text-slate-300 text-center ${rowPadding}`}
                    style={{ fontSize: valueFontSize }}
                  >
                    {fmtFuel(max)}
                  </div>
                  <div
                    className={`text-slate-300 text-center ${rowPadding}`}
                    style={{ fontSize: valueFontSize }}
                  >
                    {fmt(maxData.laps, isFinite(maxData.laps))}
                  </div>
                  <div
                    className={`${getFuelToAddClass(maxData)} text-center ${actionCellCls}`}
                    style={{ fontSize: valueFontSize }}
                  >
                    {formatFuelToAdd(maxData)}
                  </div>
                </div>
              );
            case 'last':
              if (!showLast) return null;
              return (
                <div key="last" className={rowCls}>
                  <div
                    className={`text-slate-400 ${rowPadding}`}
                    style={{ fontSize: labelFontSize }}
                  >
                    {t('consumptionGrid.row.last.short')}
                  </div>
                  <div
                    className={`text-slate-300 text-center ${rowPadding}`}
                    style={{ fontSize: valueFontSize }}
                  >
                    {fmtFuel(last)}
                  </div>
                  <div
                    className={`text-slate-300 text-center ${rowPadding}`}
                    style={{ fontSize: valueFontSize }}
                  >
                    {fmt(lastData.laps, isFinite(lastData.laps))}
                  </div>
                  <div
                    className={`${getFuelToAddClass(lastData)} text-center ${actionCellCls}`}
                    style={{ fontSize: valueFontSize }}
                  >
                    {formatFuelToAdd(lastData)}
                  </div>
                </div>
              );
            case 'min':
              if (!showMin) return null;
              return (
                <div key="min" className={rowCls}>
                  <div
                    className={`text-slate-400 ${rowPadding}`}
                    style={{ fontSize: labelFontSize }}
                  >
                    {t('consumptionGrid.row.min.short')}
                  </div>
                  <div
                    className={`text-slate-300 text-center ${rowPadding}`}
                    style={{ fontSize: valueFontSize }}
                  >
                    {fmtFuel(min)}
                  </div>
                  <div
                    className={`text-slate-300 text-center ${rowPadding}`}
                    style={{ fontSize: valueFontSize }}
                  >
                    {fmt(minData.laps, isFinite(minData.laps))}
                  </div>
                  <div
                    className={`${getFuelToAddClass(minData)} text-center ${actionCellCls}`}
                    style={{ fontSize: valueFontSize }}
                  >
                    {formatFuelToAdd(minData)}
                  </div>
                </div>
              );
            case 'qual':
              if (settings?.showQualifyConsumption === false || qual <= 0)
                return null;
              return (
                <div key="qual" className={rowCls}>
                  <div
                    className={`text-slate-400 ${rowPadding}`}
                    style={{ fontSize: labelFontSize }}
                  >
                    {t('consumptionGrid.row.qualify.short')}
                  </div>
                  <div
                    className={`text-slate-300 text-center ${rowPadding}`}
                    style={{ fontSize: valueFontSize }}
                  >
                    {qual > 0 ? fmtFuel(qual) : '--'}
                  </div>
                  <div
                    className={`text-slate-300 text-center ${rowPadding}`}
                    style={{ fontSize: valueFontSize }}
                  >
                    {fmt(qualData.laps, isFinite(qualData.laps))}
                  </div>
                  <div
                    className={`${getFuelToAddClass(qualData)} text-center ${actionCellCls}`}
                    style={{ fontSize: valueFontSize }}
                  >
                    {isRace && qual > 0 ? formatFuelToAdd(qualData) : '--'}
                  </div>
                </div>
              );
            default:
              return null;
          }
        };

        const uniqueOrder = Array.from(new Set(order));
        return uniqueOrder.map((id) => renderRow(id));
      })()}
      {showVirtualEnergy && (
        <div className={recommendedRowCls}>
          <div
            className={`text-white font-semibold ${rowPadding}`}
            style={{ fontSize: labelFontSize }}
          >
            {t('consumptionGrid.row.virtualEnergy.short')}
          </div>
          <div
            className={`text-white text-center ${rowPadding} font-bold`}
            style={{ fontSize: valueFontSize }}
          >
            {vePerLap > 0 ? `${vePerLap.toFixed(1)}%` : '--'}
          </div>
          <div
            className={`text-white text-center ${rowPadding} font-bold`}
            style={{ fontSize: valueFontSize }}
          >
            {veLaps !== undefined ? veLaps.toFixed(1) : '--'}
          </div>
          <div
            className={`${veToAdd === undefined ? 'text-slate-300' : veToAdd > veBudget ? 'text-red-400' : 'text-emerald-400'} text-center ${actionCellCls} font-bold`}
            style={{ fontSize: valueFontSize }}
          >
            {veToAdd === undefined
              ? '--'
              : `+${veToAdd > 0 ? Math.ceil(veToAdd) : 0}%`}
          </div>
        </div>
      )}
      <div className="col-span-4 mt-1 grid grid-cols-[1fr_auto] items-center bg-slate-900/30 px-1 py-1 tabular-nums">
        <div className="flex items-baseline gap-1">
          <span
            className={`font-bold tracking-wide ${pitWindowStatusClass}`}
            style={{ fontSize: valueFontSize }}
          >
            {pitWindowStatus}
          </span>
          <span
            className="font-bold text-white"
            style={{ fontSize: valueFontSize }}
          >
            {pitWindowLabel}
          </span>
        </div>
        <div className="flex items-baseline gap-1">
          <span
            className="font-semibold tracking-wide text-slate-500"
            style={{ fontSize: labelFontSize }}
          >
            {t('consumptionGrid.header.add.short')}
          </span>
          <strong
            className={getFuelToAddClass(
              displayData?.isEnergyLimited &&
                displayData.fuelToAdd !== undefined
                ? {
                    ...avgData,
                    refuel: displayData.fuelToAdd,
                    fitsInTank:
                      tankCapacity <= 0 ||
                      fuelAtPlannedStop + displayData.fuelToAdd <= tankCapacity,
                  }
                : avgData
            )}
            style={{ fontSize: valueFontSize }}
          >
            {hasStrategy
              ? `+${fmtFuel(
                  displayData?.isEnergyLimited &&
                    displayData.fuelToAdd !== undefined
                    ? displayData.fuelToAdd
                    : avgData.refuel
                )} ${fuelUnits}`
              : '--'}
          </strong>
        </div>
      </div>
      {showVirtualEnergy && (
        <div className="col-span-4 grid grid-cols-[1fr_auto] items-center bg-slate-900/30 px-1 py-1 tabular-nums border-t border-slate-700/40">
          <span
            className="font-semibold tracking-wide text-slate-500"
            style={{ fontSize: labelFontSize }}
          >
            {t('consumptionGrid.fuelRatio.short')}
          </span>
          <span
            className="text-slate-300"
            style={{ fontSize: valueFontSize }}
            title={t('consumptionGrid.fuelRatio.description')}
          >
            {currentRatio !== undefined ? currentRatio.toFixed(2) : '--'}
            {' → '}
            <strong
              className={
                recommendedRatio === undefined
                  ? 'text-slate-300'
                  : ratioMatches
                    ? 'text-emerald-400'
                    : 'text-amber-300'
              }
            >
              {recommendedRatio !== undefined
                ? recommendedRatio.toFixed(2)
                : '--'}
            </strong>
          </span>
        </div>
      )}
    </div>
  );
};
