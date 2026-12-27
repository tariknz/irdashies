import React from 'react';
import { useT } from '@irdashies/i18n';
import { formatFuel, gallonsToLiters } from '@irdashies/domain/units/fuel';
import type { FuelCalculation, FuelCalculatorSettings } from '../types';
import { useFuelProjectionSnapshot } from '@irdashies/context';

interface FuelCalculatorWidgetProps {
  fuelData: FuelCalculation | null;
  displayData: FuelCalculation;
  fuelUnits?: 'L' | 'gal';
  settings?: FuelCalculatorSettings;
  widgetId?: string;
  customStyles?: {
    fontSize?: number;
    labelFontSize?: number;
    valueFontSize?: number;
    barFontSize?: number;
  };
  compactMode?: 'off' | 'compact' | 'ultra';
}

export const FuelCalculatorTargetMessage: React.FC<
  FuelCalculatorWidgetProps
> = ({
  fuelData,
  displayData,
  fuelUnits = 'L',
  settings,
  widgetId,
  customStyles,
  compactMode,
}) => {
  const t = useT('widgets/fuel');
  const sessionType = useFuelProjectionSnapshot()?.sessionType;
  const isTesting =
    sessionType === 'Offline Testing' || sessionType === 'Practice';

  if (!settings?.enableTargetPitLap || !settings.targetPitLap || !fuelData)
    return null;

  const targetLap = settings.targetPitLap;
  const lapsLeftAfterPit = Math.max(0, fuelData.totalLaps - targetLap);
  const safetyMargin = settings?.safetyMargin ?? 0.05;
  // Select consumption based on basis setting
  const basis = settings?.targetPitLapBasis || 'avg';
  let consumption: number | null = displayData.avgLaps;

  switch (basis) {
    case 'avg':
      consumption = displayData.avgLaps;
      break;
    case 'avg10':
      consumption = displayData.avg10Laps;
      break;
    case 'last':
      consumption = displayData.lastLapUsage;
      break;
    case 'max':
      consumption = displayData.maxLapUsage;
      break;
    case 'min':
      consumption = displayData.minLapUsage;
      break;
    case 'qual':
      consumption = displayData.maxQualify ?? 0;
      break;
  }

  // Fallback if selected is 0 or null
  consumption =
    consumption || displayData.avgLaps || displayData.avg10Laps || 0;
  // Additive Safety Margin logic
  const marginAmount =
    fuelUnits === 'gal' ? gallonsToLiters(safetyMargin) : safetyMargin;
  const fuelNeeded = lapsLeftAfterPit * consumption + marginAmount;
  const fuelToAddHypothetical = Math.max(0, fuelNeeded);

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
      : '16px';

  const lapsToTarget = Math.max(0, targetLap - fuelData.currentLap);
  const fuelReachableLaps =
    consumption > 0 ? displayData.fuelLevel / consumption : 0;
  const energyReachableLaps = displayData.isEnergyLimited
    ? displayData.lapsWithEnergy
    : undefined;
  const targetReachable =
    !displayData.isEnergyLimited ||
    (energyReachableLaps !== undefined &&
      lapsToTarget <= Math.min(fuelReachableLaps, energyReachableLaps));
  const needDisplay =
    isTesting || consumption === 0 || !targetReachable
      ? '--'
      : `+${formatFuel(fuelToAddHypothetical, fuelUnits, 1)}`;

  return (
    <div
      className={`${compactMode === 'ultra' ? '' : compactMode === 'compact' ? 'p-1' : 'p-2'} border-t border-slate-600/30 flex items-center justify-between ${compactMode !== 'off' ? 'mb-0.5' : 'mb-2'}`}
    >
      <div
        className={`flex items-center ${compactMode !== 'off' ? 'gap-1' : 'gap-2'}`}
      >
        <span
          className="text-slate-400 font-medium"
          style={{ fontSize: labelFontSize }}
        >
          {t('targetMessage.target.short')}
        </span>
        <span
          className="text-white font-bold"
          style={{ fontSize: valueFontSize }}
        >
          {t('common:lap.number.short', { lap: targetLap })}
        </span>
      </div>
      <div className="text-xs">
        <span className="text-slate-400" style={{ fontSize: labelFontSize }}>
          {t('targetMessage.need.short')}
        </span>
        <span
          className="text-white font-medium ml-1"
          style={{ fontSize: valueFontSize }}
        >
          {needDisplay}
        </span>
      </div>
    </div>
  );
};
