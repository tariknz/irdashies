import { gallonsToLiters } from '@irdashies/domain/units/fuel';
import React from 'react';
import { useT } from '@irdashies/i18n';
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

// Helper component for the Target row to avoid duplication
const TargetScenarioRow: React.FC<{
  targetLap: number;
  fuelData: FuelCalculation;
  displayData: FuelCalculation;
  settings: FuelCalculatorSettings;
  valueFontSize: string;
  isTesting: boolean;
  compactMode?: 'off' | 'compact' | 'ultra';
}> = ({
  targetLap,
  fuelData,
  displayData,
  settings,
  valueFontSize,
  isTesting,
  compactMode,
}) => {
  const t = useT('widgets/fuel');
  const lapsLeftAfterPit = Math.max(0, fuelData.totalLaps - targetLap);
  const safetyMargin = settings?.safetyMargin ?? 0.05;
  // Select consumption based on basis setting
  const basis = settings?.targetPitLapBasis || 'avg';
  let consumption = displayData.avgLaps;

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
      consumption = displayData.maxQualify || 0;
      break;
  }

  // Fallback if selected is 0 or null
  consumption =
    consumption || displayData.avgLaps || displayData.avg10Laps || 0;
  const fuelToAddHypothetical =
    lapsLeftAfterPit * consumption * (1 + safetyMargin);
  const fuelBurnedToFinish = lapsLeftAfterPit * consumption;
  const estimatedFinishFuel = Math.max(
    0,
    fuelToAddHypothetical - fuelBurnedToFinish
  );

  const lapsToPit = Math.max(0, targetLap - fuelData.currentLap);
  const fuelReachableLaps =
    consumption > 0 ? displayData.fuelLevel / consumption : 0;
  const energyReachableLaps = displayData.isEnergyLimited
    ? displayData.lapsWithEnergy
    : undefined;
  const targetReachable =
    !displayData.isEnergyLimited ||
    (energyReachableLaps !== undefined &&
      lapsToPit <= Math.min(fuelReachableLaps, energyReachableLaps));
  const canShow = !isTesting && consumption > 0 && targetReachable;
  const addDisplay = canShow ? `+${fuelToAddHypothetical.toFixed(1)}` : '--';
  const finishDisplay = canShow ? estimatedFinishFuel.toFixed(1) : '--';
  const rowColor = 'text-white font-bold';
  const cellPadding =
    compactMode === 'ultra' ? '' : compactMode === 'compact' ? 'p-1' : 'p-2';

  return (
    <div className="col-span-4 grid grid-cols-subgrid bg-slate-700/50">
      <div
        className={`${rowColor} text-center ${cellPadding}`}
        style={{ fontSize: valueFontSize }}
      >
        {t('common:lap.number.short', { lap: targetLap })}
      </div>
      <div
        className={`${rowColor} text-center ${cellPadding}`}
        style={{ fontSize: valueFontSize }}
      >
        {addDisplay}
      </div>
      <div
        className={`${rowColor} text-center ${cellPadding}`}
        style={{ fontSize: valueFontSize }}
      >
        {finishDisplay}
      </div>
      <div
        className={`${rowColor} text-center ${cellPadding}`}
        style={{ fontSize: valueFontSize }}
      >
        {t('pitScenarios.target.short')}
      </div>
    </div>
  );
};

export const FuelCalculatorPitScenarios: React.FC<
  FuelCalculatorWidgetProps
> = ({
  fuelData,
  displayData,
  settings,
  widgetId,
  customStyles,
  compactMode,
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
      : '12px';

  const sessionType = useFuelProjectionSnapshot()?.sessionType;
  const isTesting = sessionType === 'Offline Testing';

  // Determine visibility based on settings (default true if missing)
  if (settings && settings.showFuelScenarios === false) return null;

  if (
    !fuelData ||
    !displayData.targetScenarios ||
    displayData.targetScenarios.length === 0
  ) {
    // Show "Pit scenarios available after more laps" placeholder if empty
    return (
      <div>
        <div className="border-t border-slate-600/30 mb-2"></div>
        <div
          className="text-[0.75em] text-center text-slate-400 mb-3 py-2 bg-slate-900/40 rounded"
          style={{ fontSize: labelFontSize }}
        >
          {t('pitScenarios.availableLater')}
        </div>
      </div>
    );
  }

  return (
    <div>
      <div
        className={`border-t border-slate-600/30 ${compactMode !== 'off' ? 'mb-0.5' : 'mb-2'}`}
      ></div>

      <div className="grid grid-cols-4 mb-3">
        <div
          className="text-slate-500 text-center"
          style={{ fontSize: labelFontSize }}
        >
          {t('pitScenarios.header.pitAt.short')}
        </div>
        <div
          className="text-slate-500 text-center"
          style={{ fontSize: labelFontSize }}
        >
          {t('pitScenarios.header.add.short')}
        </div>
        <div
          className="text-slate-500 text-center"
          style={{ fontSize: labelFontSize }}
        >
          {t('pitScenarios.header.finish.short')}
        </div>
        <div
          className="text-slate-500 text-center"
          style={{ fontSize: labelFontSize }}
        >
          {t('pitScenarios.header.window.short')}
        </div>

        {displayData.targetScenarios.map((scenario) => {
          // Calculate values for this scenario
          // const fuelPerLap = scenario.fuelPerLap;
          // const lapsToCover = fuelData.lapsRemaining; // Rough estimate, technically depends on when we pit

          const pitLap = fuelData.currentLap + scenario.laps;

          // Fuel to Add calculation:
          // Color coding
          // let colorClass = 'text-cyan-400';
          // if (scenario.isCurrentTarget) colorClass = 'text-green-400 font-medium';

          // Calculate hypothetical ADD
          // If we drive `scenario.laps` laps, we arrive at pit.
          const lapsLeftAfterPit = Math.max(0, fuelData.totalLaps - pitLap);
          const safetyMargin = settings?.safetyMargin ?? 0.05;
          const consumption = displayData.avgLaps || displayData.avg10Laps || 0;
          // Additive Safety Margin logic (value is in Liters/Gallons)
          const marginAmount =
            settings?.fuelUnits === 'gal'
              ? gallonsToLiters(safetyMargin)
              : safetyMargin;
          const calculationFuelNeeded =
            lapsLeftAfterPit * consumption + marginAmount;
          const fuelToAddHypothetical = Math.max(0, calculationFuelNeeded);

          // Calculate estimated fuel at finish: (Added) - (Needed for remaining laps)
          const fuelBurnedToFinish = lapsLeftAfterPit * consumption;
          const estimatedFinishFuel = Math.max(
            0,
            fuelToAddHypothetical - fuelBurnedToFinish
          );

          const budgetLaps =
            displayData.lapsWithBudget ??
            (displayData.isEnergyLimited ? 0 : displayData.lapsWithFuel || 0);
          let windowStatus;
          if (scenario.isCurrentTarget) {
            windowStatus = t('pitScenarios.ideal.short');
          } else if (scenario.laps < budgetLaps) {
            windowStatus = t('pitScenarios.minusOneLap.short');
          } else {
            windowStatus = t('pitScenarios.plusOneLap.short');
          }

          const addDisplay = isTesting
            ? '--'
            : `+${fuelToAddHypothetical.toFixed(1)}`;
          const finishDisplay = isTesting
            ? '--'
            : estimatedFinishFuel.toFixed(1);
          const windowDisplay = isTesting ? '--' : windowStatus;

          const rowColor = scenario.isCurrentTarget
            ? 'text-white font-bold'
            : 'text-slate-300';

          const cellPadding =
            compactMode === 'ultra'
              ? ''
              : compactMode === 'compact'
                ? 'p-1'
                : 'p-2';

          return (
            <div
              key={scenario.laps}
              className={`col-span-4 grid grid-cols-subgrid ${scenario.isCurrentTarget ? 'bg-slate-700/50' : ''}`}
            >
              <div
                className={`${rowColor} text-center ${cellPadding}`}
                style={{ fontSize: valueFontSize }}
              >
                {t('common:lap.number.short', { lap: pitLap })}
              </div>
              <div
                className={`${rowColor} text-center ${cellPadding}`}
                style={{ fontSize: valueFontSize }}
              >
                {addDisplay}
              </div>
              <div
                className={`${rowColor} text-center ${cellPadding}`}
                style={{ fontSize: valueFontSize }}
              >
                {finishDisplay}
              </div>
              <div
                className={`${rowColor} text-center ${cellPadding}`}
                style={{ fontSize: valueFontSize }}
              >
                {windowDisplay}
              </div>
            </div>
          );
        })}

        {settings?.enableTargetPitLap && settings.targetPitLap && (
          <TargetScenarioRow
            targetLap={settings.targetPitLap}
            fuelData={fuelData}
            displayData={displayData}
            settings={settings}
            valueFontSize={valueFontSize}
            isTesting={isTesting}
            compactMode={compactMode}
          />
        )}
      </div>
    </div>
  );
};
