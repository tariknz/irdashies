import type { ComponentType } from 'react';
import { useDashboard } from '@irdashies/context';
import {
  getWidgetDefaultConfig,
  type BaseWidgetSettings,
  type WidgetConfigMap,
} from '@irdashies/types';
import { useStoredTab } from '../hooks/useStoredTab';
import { useT } from '@irdashies/i18n';
import { getWidgetName } from '../../../constants/widgetNames';
import { BaseSettingsSection } from '../components/BaseSettingsSection';
import { SessionVisibility } from '../components/SessionVisibility';
import { SettingsTabBar } from '../components/SettingsTabBar';
import { TabButton } from '../components/TabButton';
import { SettingNumberRow } from '../components/SettingNumberRow';
import { SettingSliderRow } from '../components/SettingSliderRow';
import { SettingToggleRow } from '../components/SettingToggleRow';
import { SettingsSection } from '../components/SettingSection';

type DrivingMetricId =
  | 'stinthistory'
  | 'frictioncircle'
  | 'tyrepanel'
  | 'brakepressure'
  | 'suspensionposition'
  | 'trackclock'
  | 'steeringmeter'
  | 'cruiseodometer';

export function DrivingMetricSettings<K extends DrivingMetricId>({
  id,
  widgetId = id,
}: {
  id: K;
  widgetId?: string;
}) {
  const t = useT(`widgets/${id}`);
  const tSettings = useT('settings');
  const { currentDashboard } = useDashboard();
  const saved = currentDashboard?.widgets.find(
    (widget) => widget.id === widgetId
  );
  const defaults = getWidgetDefaultConfig(id);
  const [activeTab, setActiveTab] = useStoredTab('tyrePanelTab', [
    'options',
    'visibility',
  ]);
  const tabbed = id === 'tyrepanel';
  const showOptions = !tabbed || activeTab === 'options';
  const showVisibility = !tabbed || activeTab === 'visibility';
  const settings: BaseWidgetSettings<WidgetConfigMap[K]> = {
    enabled: saved?.enabled ?? false,
    config: (saved?.config as unknown as WidgetConfigMap[K]) ?? defaults,
  };
  return (
    <BaseSettingsSection
      title={getWidgetName(id, tSettings)}
      description={t('common:settingsPage.drivingMetric.description')}
      settings={settings}
      widgetId={widgetId}
    >
      {(handleConfigChange) => (
        <div className="space-y-4">
          {tabbed && (
            <SettingsTabBar>
              <TabButton
                id="options"
                activeTab={activeTab}
                setActiveTab={setActiveTab}
              >
                {t('common:settingsPage.tab.options')}
              </TabButton>
              <TabButton
                id="visibility"
                activeTab={activeTab}
                setActiveTab={setActiveTab}
              >
                {t('common:settingsPage.tab.visibility')}
              </TabButton>
            </SettingsTabBar>
          )}
          {id === 'stinthistory' && (
            <SettingsSection title={t('settings.history.title')}>
              <SettingNumberRow
                title={t('settings.stintsShown')}
                value={
                  (settings.config as WidgetConfigMap['stinthistory']).maxStints
                }
                min={1}
                max={10}
                step={1}
                onChange={(maxStints) => {
                  if (
                    !Number.isInteger(maxStints) ||
                    maxStints < 1 ||
                    maxStints > 10
                  ) {
                    return;
                  }
                  handleConfigChange({ maxStints } as unknown as Partial<
                    WidgetConfigMap[K]
                  >);
                }}
              />
            </SettingsSection>
          )}
          {id === 'tyrepanel' && showOptions && (
            <>
              <SettingsSection title={t('common:settingsPage.units')}>
                <SettingToggleRow
                  title={t('settings.useFahrenheit')}
                  enabled={
                    (settings.config as WidgetConfigMap['tyrepanel'])
                      .temperatureUnit === 'F'
                  }
                  onToggle={(enabled) =>
                    handleConfigChange({
                      temperatureUnit: enabled ? 'F' : 'C',
                    } as unknown as Partial<WidgetConfigMap[K]>)
                  }
                />
                <SettingToggleRow
                  title={t('settings.usePsi')}
                  enabled={
                    (settings.config as WidgetConfigMap['tyrepanel'])
                      .pressureUnit === 'psi'
                  }
                  onToggle={(enabled) =>
                    handleConfigChange({
                      pressureUnit: enabled ? 'psi' : 'kPa',
                    } as unknown as Partial<WidgetConfigMap[K]>)
                  }
                />
              </SettingsSection>
              <SettingsSection title={t('settings.temperatureBands.title')}>
                <SettingNumberRow
                  title={t('settings.coldBelow.title')}
                  description={t('settings.coldBelow.description')}
                  value={
                    (settings.config as WidgetConfigMap['tyrepanel'])
                      .temperatureThresholds?.cold ?? 70
                  }
                  min={0}
                  max={
                    ((settings.config as WidgetConfigMap['tyrepanel'])
                      .temperatureThresholds?.hot ?? 100) - 1
                  }
                  step={1}
                  onChange={(cold) => {
                    const other =
                      (settings.config as WidgetConfigMap['tyrepanel'])
                        .temperatureThresholds?.hot ?? 100;
                    if (cold >= other || cold < 0) return;
                    handleConfigChange({
                      temperatureThresholds: {
                        cold,
                        hot:
                          (settings.config as WidgetConfigMap['tyrepanel'])
                            .temperatureThresholds?.hot ?? 100,
                      },
                    } as unknown as Partial<WidgetConfigMap[K]>);
                  }}
                />
                <SettingNumberRow
                  title={t('settings.hotAbove.title')}
                  value={
                    (settings.config as WidgetConfigMap['tyrepanel'])
                      .temperatureThresholds?.hot ?? 100
                  }
                  min={
                    ((settings.config as WidgetConfigMap['tyrepanel'])
                      .temperatureThresholds?.cold ?? 70) + 1
                  }
                  max={200}
                  step={1}
                  onChange={(hot) => {
                    const other =
                      (settings.config as WidgetConfigMap['tyrepanel'])
                        .temperatureThresholds?.cold ?? 70;
                    if (hot <= other || hot > 200) return;
                    handleConfigChange({
                      temperatureThresholds: {
                        cold:
                          (settings.config as WidgetConfigMap['tyrepanel'])
                            .temperatureThresholds?.cold ?? 70,
                        hot,
                      },
                    } as unknown as Partial<WidgetConfigMap[K]>);
                  }}
                />
              </SettingsSection>
              <SettingsSection title={t('settings.treadBands.title')}>
                <SettingNumberRow
                  title={t('settings.wornBelow.title')}
                  description={t('settings.wornBelow.description')}
                  value={
                    (settings.config as WidgetConfigMap['tyrepanel'])
                      .wearThresholds?.worn ?? 60
                  }
                  min={
                    (settings.config as WidgetConfigMap['tyrepanel'])
                      .wearThresholds?.replace ?? 30
                  }
                  max={100}
                  step={1}
                  onChange={(worn) => {
                    const other =
                      (settings.config as WidgetConfigMap['tyrepanel'])
                        .wearThresholds?.replace ?? 30;
                    if (worn < other || worn > 100) return;
                    handleConfigChange({
                      wearThresholds: {
                        worn,
                        replace:
                          (settings.config as WidgetConfigMap['tyrepanel'])
                            .wearThresholds?.replace ?? 30,
                      },
                    } as unknown as Partial<WidgetConfigMap[K]>);
                  }}
                />
                <SettingNumberRow
                  title={t('settings.replaceBelow.title')}
                  value={
                    (settings.config as WidgetConfigMap['tyrepanel'])
                      .wearThresholds?.replace ?? 30
                  }
                  min={0}
                  max={
                    (settings.config as WidgetConfigMap['tyrepanel'])
                      .wearThresholds?.worn ?? 60
                  }
                  step={1}
                  onChange={(replace) => {
                    const other =
                      (settings.config as WidgetConfigMap['tyrepanel'])
                        .wearThresholds?.worn ?? 60;
                    if (replace > other || replace < 0) return;
                    handleConfigChange({
                      wearThresholds: {
                        worn:
                          (settings.config as WidgetConfigMap['tyrepanel'])
                            .wearThresholds?.worn ?? 60,
                        replace,
                      },
                    } as unknown as Partial<WidgetConfigMap[K]>);
                  }}
                />
              </SettingsSection>
            </>
          )}
          {id === 'cruiseodometer' && (
            <SettingsSection title={t('common:settingsPage.units')}>
              <SettingToggleRow
                title={t('settings.useMiles')}
                enabled={
                  (settings.config as WidgetConfigMap['cruiseodometer'])
                    .distanceUnit === 'mi'
                }
                onToggle={(enabled) =>
                  handleConfigChange({
                    distanceUnit: enabled ? 'mi' : 'km',
                  } as unknown as Partial<WidgetConfigMap[K]>)
                }
              />
            </SettingsSection>
          )}
          {showOptions && (
            <SettingsSection
              title={t('common:settingsPage.display')}
              scaleWidgetId={widgetId}
            >
              <SettingSliderRow
                title={t('common:settingsPage.drivingMetric.backgroundOpacity')}
                value={settings.config.background.opacity}
                units="%"
                min={0}
                max={100}
                step={5}
                onChange={(opacity) =>
                  handleConfigChange({
                    background: { opacity },
                  } as unknown as Partial<WidgetConfigMap[K]>)
                }
              />
            </SettingsSection>
          )}
          {showVisibility && (
            <SettingsSection title={t('common:settingsPage.visibility')}>
              <SessionVisibility
                sessionVisibility={settings.config.sessionVisibility}
                handleConfigChange={
                  handleConfigChange as unknown as (
                    config: Record<string, unknown>
                  ) => void
                }
              />
              <SettingToggleRow
                title={t('common:settingsPage.showOnlyWhenOnTrack')}
                enabled={settings.config.showOnlyWhenOnTrack}
                onToggle={(showOnlyWhenOnTrack) =>
                  handleConfigChange({
                    showOnlyWhenOnTrack,
                  } as unknown as Partial<WidgetConfigMap[K]>)
                }
              />
            </SettingsSection>
          )}
        </div>
      )}
    </BaseSettingsSection>
  );
}

const drivingMetricPage = (
  id: DrivingMetricId
): ComponentType<{ widgetId?: string; widgetType?: string }> =>
  function DrivingMetricSettingsPage({ widgetId }) {
    return <DrivingMetricSettings id={id} widgetId={widgetId} />;
  };

export const drivingMetricSettingsPages = {
  stinthistory: drivingMetricPage('stinthistory'),
  frictioncircle: drivingMetricPage('frictioncircle'),
  tyrepanel: drivingMetricPage('tyrepanel'),
  brakepressure: drivingMetricPage('brakepressure'),
  suspensionposition: drivingMetricPage('suspensionposition'),
  trackclock: drivingMetricPage('trackclock'),
  steeringmeter: drivingMetricPage('steeringmeter'),
  cruiseodometer: drivingMetricPage('cruiseodometer'),
};
