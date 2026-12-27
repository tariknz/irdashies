import React, { useMemo } from 'react';
import { useT } from '@irdashies/i18n';
import type { FuelCalculatorSettings, FuelCalculation } from '../types';
import { MAX_LAP_HISTORY } from '@irdashies/context';
import { formatFuel } from '@irdashies/domain/units/fuel';
import { ConsumptionGraphWidget } from './ConsumptionGraphWidget';
import { useFuelHistory } from './useFuelHistory';

interface FuelCalculatorWidgetProps {
  fuelData?: FuelCalculation | null;
  displayData?: FuelCalculation | null;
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

export const FuelHistory: React.FC<FuelCalculatorWidgetProps> = ({
  settings,
  fuelUnits,
  widgetId,
  customStyles,
  compactMode = 'off',
}) => {
  const t = useT('widgets/fuel');
  // Custom style handling
  const widgetStyle = useMemo(
    () =>
      customStyles || (widgetId && settings?.widgetStyles?.[widgetId]) || {},
    [customStyles, widgetId, settings?.widgetStyles]
  );

  const styles = useMemo(() => {
    return {
      fontSize: widgetStyle.fontSize ? `${widgetStyle.fontSize}px` : undefined,
    };
  }, [widgetStyle.fontSize]);

  // Default to histogram if not specified in settings
  const fuelHistoryType = settings?.fuelHistoryType || 'histogram';

  const configuredLapCount = settings?.fuelHistoryLapCount;
  const tableLapCount =
    typeof configuredLapCount === 'number' &&
    Number.isFinite(configuredLapCount)
      ? Math.max(1, Math.min(MAX_LAP_HISTORY, Math.floor(configuredLapCount)))
      : 5;
  const history = useFuelHistory({
    type: fuelHistoryType,
    tableLapCount,
    graphLapCount: fuelHistoryType === 'line' ? 30 : 15,
    visible: settings?.showFuelHistory !== false,
  });

  if (settings && settings.showFuelHistory === false) return null;

  const paddingClass =
    compactMode === 'ultra' ? '' : compactMode === 'compact' ? 'p-1' : 'p-2';

  if (fuelHistoryType === 'table') {
    const labelFontSize = widgetStyle.labelFontSize || widgetStyle.fontSize;
    const valueFontSize = widgetStyle.valueFontSize || widgetStyle.fontSize;
    const rows = history.rows;

    return (
      <div
        style={styles}
        className={`${paddingClass} ${compactMode !== 'off' ? 'mt-1 mb-0.5' : 'mt-2 mb-1'} w-full min-w-0`}
      >
        <div
          className="mb-1 flex items-center justify-between text-xs font-bold uppercase text-slate-400"
          style={{ fontSize: labelFontSize }}
        >
          <span>{t('history.title')}</span>
          {history.sample && (
            <span className="text-amber-400">{t('history.preview')}</span>
          )}
        </div>
        <table className="w-full text-sm tabular-nums">
          <caption className="sr-only">{t('history.description')}</caption>
          <thead
            className="text-xs text-slate-400"
            style={{ fontSize: labelFontSize }}
          >
            <tr className="border-b border-slate-700/50">
              <th scope="col" className="py-1 text-left font-normal">
                {t('history.lap')}
              </th>
              <th scope="col" className="py-1 text-right font-normal">
                {t('history.fuelUsed')}
              </th>
            </tr>
          </thead>
          <tbody className="text-slate-100" style={{ fontSize: valueFontSize }}>
            {rows.map((lap) => (
              <tr
                key={`${lap.sessionNum ?? 'unknown'}:${lap.lapNumber}:${lap.timestamp}`}
                className="border-b border-slate-700/30 last:border-0"
              >
                <td className={compactMode === 'off' ? 'py-1' : 'py-0.5'}>
                  {lap.lapNumber}
                </td>
                <td className="text-right">
                  {formatFuel(lap.fuelUsed, fuelUnits)}
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td
                  colSpan={2}
                  className="py-2 text-center text-xs text-slate-400"
                >
                  {t('history.waiting')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <div
      style={styles}
      className={`${paddingClass} ${compactMode !== 'off' ? 'mt-1 mb-0.5' : 'mt-2 mb-1'} w-full flex-1 min-h-[60px] flex flex-col`}
    >
      <ConsumptionGraphWidget
        graphData={history.graph}
        preview={history.sample}
        consumptionGraphType={fuelHistoryType}
        fuelUnits={fuelUnits}
        showConsumptionGraph={true}
        editMode={false}
        manualTarget={settings?.manualTarget}
        height={settings?.widgetStyles?.[widgetId || '']?.height}
        labelFontSize={widgetStyle?.labelFontSize || widgetStyle?.fontSize}
        valueFontSize={widgetStyle?.valueFontSize || widgetStyle?.fontSize}
        barFontSize={widgetStyle?.barFontSize}
      />
    </div>
  );
};
