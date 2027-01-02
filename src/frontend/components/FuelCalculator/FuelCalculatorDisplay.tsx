import { Fragment, useMemo, useState, useEffect } from 'react';
import { useT } from '@irdashies/i18n';
import { FuelPitRejoin } from './widgets/FuelPitRejoin';
import { useDashboard, useFuelProjectionSnapshot } from '@irdashies/context';
import {
  FuelCalculatorHeader,
  FuelCalculatorGauge,
  FuelCalculatorConsumptionGrid,
  FuelCalculatorPitScenarios,
  FuelCalculatorTimeEmpty,
  FuelHistory,
  FuelCalculatorTargetMessage,
  FuelCalculatorConfidence,
  FuelCalculatorEconomyPredict,
  FuelCalculatorFinishFuel,
} from './widgets/FuelCalculatorWidgets';
import type { FuelCalculatorSettings, FuelCalculation } from './types';
import type { LayoutNode } from '@irdashies/types';
import { DEFAULT_FUEL_LAYOUT_TREE } from '@irdashies/types';

const EMPTY_DATA: FuelCalculation = {
  fuelLevel: 0,
  lastLapUsage: 0,
  avgLaps: 0,
  avg10Laps: 0,
  avgAllGreenLaps: 0,
  minLapUsage: 0,
  maxLapUsage: 0,
  lapsWithFuel: 0,
  lapsRemaining: 0,
  totalLaps: 0,
  fuelToFinish: 0,
  fuelToAdd: 0,
  canFinish: false,
  targetConsumption: 0,
  confidence: 'low',
  pitWindowOpen: 0,
  pitWindowClose: 0,
  currentLap: 0,
  fuelAtFinish: 0,
  avgLapTime: 0,
  projectedLapUsage: 0,
  maxQualify: null,
  fuelStatus: 'safe',
};

export const FuelCalculatorDisplay = ({
  fuelData,
  ...settings
}: FuelCalculatorSettings & { fuelData: FuelCalculation | null }) => {
  const t = useT('widgets/fuel');
  // Visual Edit Mode & Demo Mode
  const { editMode, currentDashboard } = useDashboard();
  const generalSettings = currentDashboard?.generalSettings;
  const { fuelUnits } = settings;

  const projection = useFuelProjectionSnapshot();
  const visibilityKey = projection?.sessionType
    ? {
        Race: 'race',
        'Lone Qualify': 'loneQualify',
        'Private Qualify': 'loneQualify',
        'Open Qualify': 'openQualify',
        Practice: 'practice',
        'Offline Testing': 'offlineTesting',
      }[projection.sessionType]
    : undefined;
  const isSessionVisible = visibilityKey
    ? (settings.sessionVisibility?.[
        visibilityKey as keyof typeof settings.sessionVisibility
      ] ?? true)
    : true;

  // Derived Settings based on General linkage
  // Use the full string so compact vs ultra can be distinguished downstream
  const derivedCompactMode: 'off' | 'compact' | 'ultra' =
    settings.useGeneralCompactMode
      ? (generalSettings?.compactMode ?? 'off')
      : 'off';

  const derivedFontStyles = useMemo(() => {
    if (!settings.useGeneralFontSize || !generalSettings?.fontSize) {
      return settings.widgetStyles || {};
    }

    // Map general font size preset to pixel values
    const sizeMap: Record<
      string,
      { label: number; value: number; bar: number }
    > = {
      xs: { label: 10, value: 11, bar: 9 },
      sm: { label: 11, value: 12, bar: 10 },
      md: { label: 12, value: 13, bar: 11 },
      lg: { label: 13, value: 14, bar: 12 },
      xl: { label: 14, value: 15, bar: 13 },
      '2xl': { label: 15, value: 16, bar: 14 },
      '3xl': { label: 16, value: 17, bar: 15 },
      '4xl': { label: 17, value: 18, bar: 16 },
      '5xl': { label: 18, value: 19, bar: 17 },
      '6xl': { label: 19, value: 20, bar: 18 },
      '7xl': { label: 20, value: 21, bar: 19 },
      '8xl': { label: 21, value: 22, bar: 20 },
      '9xl': { label: 22, value: 23, bar: 21 },
    };

    const preset = sizeMap[generalSettings.fontSize] ?? sizeMap['sm'];

    // Return a virtual style object that all widgets will use
    // We simulate that every widget requested via widgetId gets these same sizes
    return new Proxy(
      {},
      {
        get: () => ({
          labelFontSize: preset.label,
          valueFontSize: preset.value,
          barFontSize: preset.bar,
        }),
      }
    ) as Record<
      string,
      {
        fontSize?: number;
        labelFontSize?: number;
        valueFontSize?: number;
        barFontSize?: number;
        height?: number;
      }
    >;
  }, [
    settings.useGeneralFontSize,
    settings.widgetStyles,
    generalSettings?.fontSize,
  ]);

  const layoutTree: LayoutNode = useMemo(() => {
    // If we have a custom layout tree in settings, use it
    if (
      settings.layoutTree &&
      (settings.layoutTree as Record<string, unknown>).type
    ) {
      return settings.layoutTree as LayoutNode;
    }

    // Fallback to default structure
    return DEFAULT_FUEL_LAYOUT_TREE;
  }, [settings.layoutTree]);

  const isOnTrack = projection?.isOnTrack ?? false;

  const currentFuelLevel = projection?.fuelLevel;

  const predictiveUsage = fuelData?.projectedLapUsage || 0;
  const qualifyConsumption = fuelData?.maxQualify || null;

  const displayData = useMemo(() => {
    if (!fuelData) return EMPTY_DATA;
    return fuelData;
  }, [fuelData]);

  // Frozen snapshot of fuel data, updated on lap changes and garage fuel changes.
  // Used by grid/scenarios/target widgets so pit-entry numbers stay
  // stable while live fuel level changes during refuelling.
  const [frozenFuelData, setFrozenFuelData] = useState(fuelData);

  useEffect(() => {
    if (fuelData) {
      setFrozenFuelData((prev) => {
        // Update snapshot if:
        // 1. We don't have a previous snapshot
        // 2. The current lap has changed
        // 3. The first estimate arrives asynchronously before the first lap finishes.
        // 4. The last finished lap count has changed (crucial for catching the update after crossing the line)
        // 5. The fuel level changed while out of the car (garage setup)
        if (
          !prev ||
          prev.rangeOnly !== fuelData.rangeOnly ||
          prev.currentLap !== fuelData.currentLap ||
          (prev.avgLaps === 0 && fuelData.avgLaps > 0) ||
          (prev.energyUnverified &&
            fuelData.avgVirtualEnergyPerLap !== undefined) ||
          prev.lastFinishedLap !== fuelData.lastFinishedLap ||
          (!isOnTrack && prev.fuelLevel !== fuelData.fuelLevel)
        ) {
          return fuelData;
        }
        return prev;
      });
    }
  }, [fuelData, isOnTrack]);

  // Frozen Display Data (for Grid)
  const frozenDisplayData = useMemo(() => {
    if (!frozenFuelData) {
      return EMPTY_DATA;
    }

    const level = frozenFuelData.fuelLevel;
    const avgFuelPerLap = frozenFuelData.avgLaps || frozenFuelData.lastLapUsage;
    const lapsWithFuel = avgFuelPerLap > 0 ? level / avgFuelPerLap : 0;
    const fuelAtFinish = level - frozenFuelData.lapsRemaining * avgFuelPerLap;

    return {
      ...frozenFuelData,
      fuelLevel: level,
      lapsWithFuel,
      pitWindowClose: frozenFuelData.pitWindowClose,
      fuelAtFinish,
      targetScenarios: frozenFuelData.targetScenarios,
      maxQualify: qualifyConsumption,
    };
  }, [frozenFuelData, qualifyConsumption]);

  const hasSettings = !!settings;

  // Safety fallback
  if (!hasSettings)
    return <div className="text-red-500">{t('display.missingSettings')}</div>;

  if (!editMode && settings?.showOnlyWhenOnTrack && !isOnTrack) return null;
  if (!editMode && !isSessionVisible) return <></>;

  const renderWidget = (widgetId: string) => {
    const widgetStyles = derivedFontStyles[widgetId] || derivedFontStyles; // Proxy or direct
    const widgetProps = {
      widgetId: widgetId,
      fuelData: fuelData,
      displayData: displayData,
      fuelUnits: fuelUnits,
      settings: settings,
      customStyles: widgetStyles,
      compactMode: derivedCompactMode,
    };

    switch (widgetId) {
      case 'fuelHeader':
        return <FuelCalculatorHeader {...widgetProps} />;
      case 'fuelGauge':
        return <FuelCalculatorGauge {...widgetProps} />;
      case 'fuelGrid':
        return (
          <FuelCalculatorConsumptionGrid
            {...widgetProps}
            fuelData={frozenFuelData}
            liveFuelData={fuelData}
            liveFuelLevel={currentFuelLevel}
            predictiveUsage={predictiveUsage}
            displayData={frozenDisplayData}
          />
        );
      case 'fuelPitRejoin':
        return (
          <FuelPitRejoin
            rejoinPosition={settings.rejoinPosition}
            rejoinTraffic={settings.rejoinTraffic}
            rejoinWhen={settings.rejoinWhen}
            rejoinShowLoss={settings.rejoinShowLoss}
            rejoinIdentity={settings.rejoinIdentity}
            labelSize={derivedFontStyles[widgetId]?.labelFontSize}
            valueSize={derivedFontStyles[widgetId]?.valueFontSize}
            compact={derivedCompactMode !== 'off'}
          />
        );
      case 'fuelScenarios':
        if (fuelData?.rangeOnly || frozenFuelData?.rangeOnly) return null;
        return (
          <FuelCalculatorPitScenarios
            {...widgetProps}
            fuelData={frozenFuelData}
            displayData={frozenDisplayData}
          />
        );
      case 'fuelTimeEmpty':
        return <FuelCalculatorTimeEmpty {...widgetProps} />;
      case 'fuelGraph':
      case 'historyGraph':
        return <FuelHistory {...widgetProps} />;
      case 'fuelTargetMessage':
        if (fuelData?.rangeOnly || frozenFuelData?.rangeOnly) return null;
        return (
          <FuelCalculatorTargetMessage
            {...widgetProps}
            fuelData={frozenFuelData}
            displayData={frozenDisplayData}
          />
        );
      case 'fuelConfidence':
        return <FuelCalculatorConfidence {...widgetProps} />;

      case 'fuelEconomyPredict':
        if (fuelData?.rangeOnly || frozenFuelData?.rangeOnly) return null;
        return (
          <FuelCalculatorEconomyPredict
            {...widgetProps}
            fuelData={frozenFuelData}
            displayData={displayData}
          />
        );
      case 'fuelAtFinish':
        if (fuelData?.rangeOnly || frozenFuelData?.rangeOnly) return null;
        return (
          <FuelCalculatorFinishFuel
            {...widgetProps}
            fuelData={frozenFuelData}
            displayData={frozenDisplayData}
          />
        );
      default:
        return null;
    }
  };

  const renderLayout = (node: LayoutNode): React.ReactNode => {
    if (!node || !node.type) return null;
    if (node.type === 'box') {
      const isHorizontalBox = node.direction === 'row';
      return (
        <div
          className="flex flex-col w-full min-w-0"
          style={{ flex: `${node.weight || 1} 1 0%` }}
        >
          <div
            className={`flex flex-1 ${isHorizontalBox ? 'flex-row items-center justify-around' : 'flex-col'} w-full`}
          >
            {Array.from(new Set(node.widgets || [])).map((widgetId) => (
              <div
                key={widgetId}
                data-widget-id={widgetId}
                className={`min-w-0 flex flex-col w-full ${isHorizontalBox ? 'flex-1' : 'flex-none'}`}
              >
                {renderWidget(widgetId)}
              </div>
            ))}
          </div>
        </div>
      );
    }
    if (node.type === 'split') {
      return (
        <div
          className={`flex gap-1 min-w-0 ${node.direction === 'row' ? 'flex-row items-center' : 'flex-col'} h-full`}
          style={{ flex: `${node.weight || 1} 1 0%` }}
        >
          {node.children?.map((child: LayoutNode) => (
            <Fragment key={child.id}>{renderLayout(child)}</Fragment>
          ))}
        </div>
      );
    }
    return null;
  };

  const currentFuelStatus = displayData.fuelStatus || 'safe';
  const showFuelStatusBorder = settings.showFuelStatusBorder ?? true;

  // A safe fuel state is the normal state, not an alert. Keep the shell quiet
  // like Standings/Relative, and reserve colour for a warning that needs action.
  const borderColorValue =
    showFuelStatusBorder && currentFuelStatus === 'caution'
      ? '#f59e0b'
      : showFuelStatusBorder && currentFuelStatus === 'danger'
        ? '#ef4444'
        : 'transparent';

  const borderWidth =
    derivedCompactMode !== 'off' ? 'border border-transparent' : 'border';
  const paddingClass = derivedCompactMode !== 'off' ? '' : 'p-2';

  return (
    <div
      className={`relative w-full flex flex-col ${borderWidth} box-border transition-colors duration-300 rounded-sm bg-slate-800/(--bg-opacity) text-white overflow-hidden ${paddingClass}`}
      style={{
        ['--bg-opacity' as string]: `${settings?.background?.opacity ?? 0}%`,
        borderColor: borderColorValue,
      }}
    >
      {layoutTree ? (
        renderLayout(layoutTree)
      ) : (
        <div className="text-red-500">{t('display.layoutError')}</div>
      )}
    </div>
  );
};
