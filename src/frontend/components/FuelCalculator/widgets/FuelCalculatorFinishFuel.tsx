import React from 'react';
import { useT } from '@irdashies/i18n';
import { formatFuel } from '@irdashies/domain/units/fuel';
import type { FuelCalculation, FuelCalculatorSettings } from '../types';

interface FuelCalculatorFinishFuelProps {
  fuelData: FuelCalculation | null;
  displayData: FuelCalculation;
  fuelUnits?: 'L' | 'gal';
  settings?: FuelCalculatorSettings;
  widgetId?: string;
  customStyles?: {
    fontSize?: number;
    labelFontSize?: number;
    valueFontSize?: number;
  };
  compactMode?: 'off' | 'compact' | 'ultra';
}

export const FuelCalculatorFinishFuel: React.FC<
  FuelCalculatorFinishFuelProps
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
  if (!fuelData) return null;

  const widgetStyle =
    customStyles || (widgetId && settings?.widgetStyles?.[widgetId]) || {};
  const labelFontSize = widgetStyle.labelFontSize
    ? `${widgetStyle.labelFontSize}px`
    : '10px';
  const valueFontSize = widgetStyle.valueFontSize
    ? `${widgetStyle.valueFontSize}px`
    : '14px';
  const balance = displayData.fuelAtFinish;
  const isShort = balance < 0;
  const value = formatFuel(Math.abs(balance), fuelUnits, 1);
  const padding =
    compactMode === 'ultra' ? '' : compactMode === 'compact' ? 'p-1' : 'p-2';

  const vePerLap = displayData.avgVirtualEnergyPerLap ?? 0;
  const veAtFinish =
    (settings?.showVirtualEnergy ?? true) &&
    displayData.isEnergyLimited &&
    displayData.virtualEnergy !== undefined &&
    vePerLap > 0
      ? displayData.virtualEnergy - displayData.lapsRemaining * vePerLap
      : undefined;
  const veIsShort = (veAtFinish ?? 0) < 0;
  const veValue =
    veAtFinish !== undefined
      ? `${veIsShort ? '-' : '+'}${Math.abs(veAtFinish).toFixed(1)}%`
      : '';

  return (
    <div
      className={`${padding} flex items-center justify-between gap-2 border-t border-slate-600/30`}
    >
      <span
        className="min-w-0 font-semibold tracking-wide text-slate-400 uppercase"
        style={{ fontSize: labelFontSize }}
      >
        {t('finishFuel.title')}
      </span>
      <span
        className="flex min-w-0 flex-1 flex-wrap items-baseline justify-end gap-x-1 font-bold tabular-nums"
        style={{ fontSize: valueFontSize }}
      >
        <span className={isShort ? 'text-red-400' : 'text-emerald-400'}>
          {isShort ? `-${value}` : `+${value}`}
        </span>
        {veAtFinish !== undefined && (
          <>
            <span className="text-slate-500" aria-hidden="true">
              ·
            </span>
            <span className="text-slate-400">
              {t('gauge.virtualEnergy.short')}
            </span>
            <span className={veIsShort ? 'text-red-400' : 'text-emerald-400'}>
              {veValue}
            </span>
          </>
        )}
      </span>
    </div>
  );
};
