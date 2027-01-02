import React from 'react';
import { Trans } from 'react-i18next';
import { useT } from '@irdashies/i18n';
import { formatFuel } from '@irdashies/domain/units/fuel';
import type { FuelCalculation, FuelCalculatorSettings } from '../types';

interface FuelCalculatorWidgetProps {
  fuelData: FuelCalculation | null;
  displayData: FuelCalculation;
  fuelUnits: 'L' | 'gal';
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

export const getFuelStatusColors = (
  status: 'safe' | 'caution' | 'danger' = 'safe'
) => {
  switch (status) {
    case 'safe':
      return {
        text: 'text-green-400',
        bar: 'from-green-500 to-green-400',
        border: 'border-green-500/50',
        bg: 'bg-green-500/10',
        borderSolid: 'border-green-500/50',
      };
    case 'caution':
      return {
        text: 'text-amber-400',
        bar: 'from-amber-500 to-amber-400',
        border: 'border-amber-500/50',
        bg: 'bg-amber-500/10',
        borderSolid: 'border-amber-500/50',
      };
    case 'danger':
      return {
        text: 'text-red-400',
        bar: 'from-red-500 to-red-400',
        border: 'border-red-500/50',
        bg: 'bg-red-500/10',
        borderSolid: 'border-red-500/50',
      };
    default:
      return {
        text: 'text-green-400',
        bar: 'from-green-500 to-green-400',
        border: 'border-green-500/50',
        bg: 'bg-green-500/10',
        borderSolid: 'border-green-500/50',
      };
  }
};

const DOT_STYLE = { 1: <span className="text-slate-500 font-medium" /> };

export const FuelCalculatorGauge: React.FC<FuelCalculatorWidgetProps> = ({
  fuelData,
  displayData,
  fuelUnits,
  settings,
  widgetId,
  customStyles,
  compactMode = 'off',
}) => {
  const t = useT('widgets/fuel');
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
      : '18px';

  if (!fuelData) return null;

  const currentFuel = displayData.fuelLevel;
  const tankCapacity = fuelData.fuelTankCapacity ?? 60;
  const fuelPct = Math.min(
    100,
    Math.max(0, (currentFuel / tankCapacity) * 100)
  );

  const status = fuelData.fuelStatus || 'safe';
  const statusColors = getFuelStatusColors(status);
  const gradient = statusColors.bar;

  const fuelString = formatFuel(currentFuel, fuelUnits, 1);
  const lapsString = displayData.lapsWithFuel.toFixed(1);
  const tankString = formatFuel(tankCapacity, fuelUnits, 0);

  const paddingClass =
    compactMode === 'ultra'
      ? ''
      : compactMode === 'compact'
        ? 'px-1 pt-1 pb-0'
        : 'px-2 pt-1 pb-0';

  return (
    <div className={`${paddingClass} mb-1`}>
      <div
        className={`flex justify-between gap-x-1 text-[0.75em] text-slate-400 font-medium items-end ${compactMode !== 'off' ? 'mb-0.5' : 'mb-1'}`}
      >
        <span
          className="uppercase tracking-wide"
          style={{ fontSize: labelFontSize }}
        >
          {t('gauge.tank')}
        </span>
        <span
          className="text-white font-bold tracking-wide"
          style={{ fontSize: valueFontSize }}
        >
          <Trans
            t={t}
            i18nKey="gauge.fuelAndLaps"
            values={{ fuel: fuelString, laps: lapsString }}
            components={DOT_STYLE}
          />
        </span>
        <span
          className="uppercase tracking-wide"
          style={{ fontSize: labelFontSize }}
        >
          {t('gauge.capacity', { tank: tankString })}
        </span>
      </div>
      <div className="h-1.5 bg-slate-700/80 rounded-sm overflow-hidden">
        <div
          className={`h-full bg-gradient-to-r ${gradient} transition-all duration-300`}
          style={{ width: `${fuelPct}%` }}
        />
      </div>
      {(settings?.showVirtualEnergy ?? true) &&
        fuelData.isEnergyLimited &&
        fuelData.virtualEnergy !== undefined && (
          <div className="mt-1">
            <div
              className={`flex justify-between gap-x-1 text-[0.75em] text-slate-400 font-medium items-end ${compactMode !== 'off' ? 'mb-0.5' : 'mb-1'}`}
            >
              <span
                className="uppercase tracking-wide"
                style={{ fontSize: labelFontSize }}
              >
                {t('gauge.virtualEnergy.short')}
              </span>
              <span
                className="text-white font-bold tracking-wide"
                style={{ fontSize: valueFontSize }}
              >
                {fuelData.lapsWithEnergy !== undefined ? (
                  <Trans
                    t={t}
                    i18nKey="gauge.energyAndLaps"
                    values={{
                      energy: fuelData.virtualEnergy.toFixed(0),
                      laps: fuelData.lapsWithEnergy.toFixed(1),
                    }}
                    components={DOT_STYLE}
                  />
                ) : (
                  <Trans
                    t={t}
                    i18nKey="gauge.energyNoLaps"
                    values={{ energy: fuelData.virtualEnergy.toFixed(0) }}
                    components={DOT_STYLE}
                  />
                )}
              </span>
              <span
                className="uppercase tracking-wide"
                style={{ fontSize: labelFontSize }}
              >
                {t('gauge.energyCapacity', {
                  energy: (fuelData.maxVirtualEnergy ?? 100).toFixed(0),
                })}
              </span>
            </div>
            <div className="h-1.5 bg-slate-700/80 rounded-sm overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-cyan-500 to-cyan-400 transition-all duration-300"
                style={{
                  width: `${Math.min(
                    100,
                    Math.max(
                      0,
                      (fuelData.virtualEnergy /
                        (fuelData.maxVirtualEnergy ?? 100)) *
                        100
                    )
                  )}%`,
                }}
              />
            </div>
          </div>
        )}
    </div>
  );
};
