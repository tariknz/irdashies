import { useStoredTab } from '../../hooks/useStoredTab';
import { useMemo } from 'react';
import { BaseSettingsSection } from '../../components/BaseSettingsSection';
import { FuelWidgetSettings, LayoutNode } from '@irdashies/types';
import { useDashboard } from '@irdashies/context';
import { useT } from '@irdashies/i18n';
import { SessionVisibility } from '../../components/SessionVisibility';
import { TabButton } from '../../components/TabButton';
import { SettingsTabBar } from '../../components/SettingsTabBar';
import { LayoutVisualizer, migrateToTree } from '../LayoutVisualizer';
import {
  DEFAULT_FUEL_LAYOUT_TREE,
  getWidgetDefaultConfig,
} from '@irdashies/types';
import { GridOrderSettingsList } from './GridOrderSettingsList';
import { AVAILABLE_WIDGETS_FUEL } from './utils';
import { FuelStatusAlertsSection } from './FuelStatusAlertsSection';
import { FuelHistorySection } from './FuelHistorySection';
import { PitStrategySection } from './PitStrategySection';
import { HistoricalStorageSection } from './HistoricalStorageSection';
import { SettingDivider } from '../../components/SettingDivider';
import { SettingsSection } from '../../components/SettingSection';
import { SettingProps, settingPropFor } from '../../components/SettingProp';

const SettingProp = settingPropFor('fuel');

const defaultConfig = getWidgetDefaultConfig('fuel');

export const SingleFuelWidgetSettings = ({
  widgetId,
  disableInternalScroll = true,
}: {
  widgetId: string;
  disableInternalScroll?: boolean;
}) => {
  const t = useT('widgets/fuel');
  const { currentDashboard } = useDashboard();

  const savedSettings = currentDashboard?.widgets.find(
    (w) => w.id === widgetId
  );
  const isGantryOnly = savedSettings?.placement === 'gantry';
  const savedConfig =
    (savedSettings?.config as FuelWidgetSettings['config'] | undefined) ??
    defaultConfig;
  const needsDefaultTree =
    !savedConfig.layoutConfig?.length && !savedConfig.layoutTree;
  const settings: FuelWidgetSettings = {
    enabled: savedSettings?.enabled ?? false,
    config: needsDefaultTree
      ? { ...savedConfig, layoutTree: DEFAULT_FUEL_LAYOUT_TREE }
      : savedConfig,
  };

  const availableWidgets = useMemo(
    () =>
      AVAILABLE_WIDGETS_FUEL.map(({ id, labelKey }) => ({
        id,
        label: t(labelKey),
      })),
    [t]
  );

  // Calculate tree state from settings (migrating if needed)
  const currentTree = useMemo(() => {
    // Validate that the tree has a type before using it
    if (settings.config.layoutTree && settings.config.layoutTree.type)
      return settings.config.layoutTree;
    // Auto-migrate legacy list to tree for the visualizer
    return migrateToTree(settings.config.layoutConfig || []);
  }, [settings.config.layoutTree, settings.config.layoutConfig]);

  const [activeTab, setActiveTab] = useStoredTab('fuelWidgetTab', [
    'layout',
    'display',
    'options',
    'history',
    'visibility',
  ]);

  if (!currentDashboard || !savedSettings) {
    return (
      <div className="p-4 text-slate-400">{t('settings.widgetNotFound')}</div>
    );
  }

  return (
    <BaseSettingsSection
      title={t('settings.page.title')}
      description={t('settings.page.description')}
      settings={settings}
      widgetId={widgetId}
      disableInternalScroll={disableInternalScroll}
      hidePositionReset={isGantryOnly || activeTab === 'history'}
    >
      {(handleConfigChange) => {
        const handleTreeUpdate = (newTree: LayoutNode) => {
          handleConfigChange({ layoutTree: newTree });
        };

        return (
          <SettingProps
            widget="fuel"
            config={settings.config}
            onChange={handleConfigChange}
          >
            <div className="space-y-4">
              <SettingsTabBar>
                <TabButton
                  id="layout"
                  activeTab={activeTab}
                  setActiveTab={setActiveTab}
                >
                  {t('common:settingsPage.tab.layout')}
                </TabButton>
                <TabButton
                  id="display"
                  activeTab={activeTab}
                  setActiveTab={setActiveTab}
                >
                  {t('common:settingsPage.tab.display')}
                </TabButton>
                <TabButton
                  id="options"
                  activeTab={activeTab}
                  setActiveTab={setActiveTab}
                >
                  {t('common:settingsPage.tab.options')}
                </TabButton>
                <TabButton
                  id="history"
                  activeTab={activeTab}
                  setActiveTab={setActiveTab}
                >
                  {t('settings.tab.history')}
                </TabButton>
                <TabButton
                  id="visibility"
                  activeTab={activeTab}
                  setActiveTab={setActiveTab}
                >
                  {t('common:settingsPage.tab.visibility')}
                </TabButton>
              </SettingsTabBar>

              <div>
                {activeTab === 'layout' && (
                  <>
                    <div className="space-y-4">
                      <div className="flex justify-between items-center">
                        <h3 className="text-lg font-medium text-slate-200">
                          {t('common:settingsPage.layoutEditor')}
                        </h3>
                        <span className="text-xs text-slate-500">
                          {t('settings.layout.dragToSplit')}
                        </span>
                      </div>

                      {currentTree && (
                        <LayoutVisualizer
                          tree={currentTree}
                          onChange={handleTreeUpdate}
                          availableWidgets={availableWidgets}
                          resizable="columns"
                        />
                      )}
                    </div>
                  </>
                )}

                {activeTab === 'display' && (
                  <div className="space-y-5">
                    <SettingsSection
                      title={t('common:settingsPage.display')}
                      scaleWidgetId={widgetId}
                    >
                      <SettingProp path="useGeneralCompactMode" />

                      <SettingProp path="background.opacity" />
                    </SettingsSection>
                  </div>
                )}

                {activeTab === 'options' && (
                  <div className="space-y-8">
                    <SettingsSection title={t('common:settingsPage.options')}>
                      <SettingProp path="fuelUnits" />

                      <SettingProp path="safetyMargin" />

                      <SettingProp path="showVirtualEnergy" />
                    </SettingsSection>

                    <FuelStatusAlertsSection
                      settings={settings}
                      onChange={handleConfigChange}
                    />

                    <SettingsSection title={t('settings.consumption.title')}>
                      <GridOrderSettingsList
                        itemsOrder={
                          settings.config.consumptionGridOrder ||
                          defaultConfig.consumptionGridOrder ||
                          []
                        }
                        onReorder={(newOrder) =>
                          handleConfigChange({ consumptionGridOrder: newOrder })
                        }
                        settings={settings}
                        handleConfigChange={handleConfigChange}
                      />
                    </SettingsSection>

                    <FuelHistorySection
                      settings={settings}
                      onChange={handleConfigChange}
                    />

                    <SettingsSection title="Pit Now — Rejoin Gaps">
                      <p className="text-sm text-slate-400">
                        Add Pit Now in the Layout editor to see who you will
                        rejoin behind and ahead of.
                      </p>
                      <SettingProp path="rejoinPosition" />
                      <SettingProp path="rejoinTraffic" />
                      <SettingProp path="rejoinIdentity" />
                      <SettingProp path="rejoinWhen" />
                      <SettingProp path="rejoinShowLoss" />
                    </SettingsSection>
                    <PitStrategySection
                      settings={settings}
                      onChange={handleConfigChange}
                    />
                  </div>
                )}

                {activeTab === 'history' && (
                  <>
                    <HistoricalStorageSection />
                  </>
                )}

                {activeTab === 'visibility' && (
                  <SettingsSection
                    title={t('common:settingsPage.sessionVisibility')}
                  >
                    <SessionVisibility
                      sessionVisibility={settings.config.sessionVisibility}
                      handleConfigChange={handleConfigChange}
                    />

                    {!isGantryOnly && (
                      <>
                        <SettingDivider />

                        <SettingProp path="showOnlyWhenOnTrack" />
                      </>
                    )}
                  </SettingsSection>
                )}
              </div>
            </div>
          </SettingProps>
        );
      }}
    </BaseSettingsSection>
  );
};
