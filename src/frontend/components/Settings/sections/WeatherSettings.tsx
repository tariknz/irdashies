import { useStoredTab } from '../hooks/useStoredTab';
import { useState } from 'react';
import { BaseSettingsSection } from '../components/BaseSettingsSection';
import {
  WeatherWidgetSettings,
  getWidgetDefaultConfig,
} from '@irdashies/types';
import { useDashboard } from '@irdashies/context';
import { TabButton } from '../components/TabButton';
import { SettingsTabBar } from '../components/SettingsTabBar';
import { SortableList } from '../../SortableList';
import { DraggableSettingItem } from '../components/DraggableSettingItem';
import { SessionVisibility } from '../components/SessionVisibility';
import { SettingDivider } from '../components/SettingDivider';
import { SettingsSection } from '../components/SettingSection';
import { SettingActionButton } from '../components/SettingActionButton';
import { SettingProps, settingPropFor } from '../components/SettingProp';
import { useT } from '@irdashies/i18n';

const SETTING_ID = 'weather';
const SettingProp = settingPropFor(SETTING_ID);

interface SortableSetting {
  id: string;
  labelKey: string;
  configKey: keyof WeatherWidgetSettings['config'];
}

interface DisplaySettingsListProps {
  itemsOrder: string[];
  onReorder: (newOrder: string[]) => void;
  settings: WeatherWidgetSettings;
  handleConfigChange: (
    changes: Partial<WeatherWidgetSettings['config']>
  ) => void;
}

const sortableSettings: SortableSetting[] = [
  {
    id: 'trackTemp',
    labelKey: 'common:settingsPage.trackTemperature',
    configKey: 'trackTemp',
  },
  {
    id: 'airTemp',
    labelKey: 'common:settingsPage.airTemperature',
    configKey: 'airTemp',
  },
  { id: 'wind', labelKey: 'common:settingsPage.wind', configKey: 'wind' },
  { id: 'humidity', labelKey: 'settings.item.humidity', configKey: 'humidity' },
  {
    id: 'precipitation',
    labelKey: 'settings.item.precipitation',
    configKey: 'precipitation',
  },
  { id: 'wetness', labelKey: 'settings.item.wetness', configKey: 'wetness' },
  {
    id: 'trackState',
    labelKey: 'settings.item.trackState',
    configKey: 'trackState',
  },
];

const defaultConfig = getWidgetDefaultConfig('weather');
const sortableSettingIds = sortableSettings.map((setting) => setting.id);

const getItemsOrder = (itemsOrder = defaultConfig.displayOrder) => {
  const validIds = new Set(sortableSettingIds);
  const filtered = itemsOrder.filter((id) => validIds.has(id));
  const present = new Set(filtered);
  const missing = sortableSettingIds.filter((id) => !present.has(id));
  return [...filtered, ...missing];
};

const DisplaySettingsList = ({
  itemsOrder,
  onReorder,
  settings,
  handleConfigChange,
}: DisplaySettingsListProps) => {
  const t = useT('widgets/weather');
  const items = itemsOrder
    .map((id) => {
      const setting = sortableSettings.find((s) => s.id === id);
      return setting ? { ...setting } : null;
    })
    .filter((s): s is SortableSetting => s !== null);

  return (
    <SortableList
      items={items}
      onReorder={(newItems) => onReorder(newItems.map((i) => i.id))}
      renderItem={(setting, sortableProps) => {
        const configValue = settings.config[setting.configKey];
        const isEnabled =
          (configValue as { enabled?: boolean } | undefined)?.enabled ?? true;

        return (
          <DraggableSettingItem
            key={setting.id}
            label={t(setting.labelKey)}
            enabled={isEnabled}
            onToggle={(enabled) => {
              const cv =
                (settings.config[setting.configKey] as
                  { enabled?: boolean; [key: string]: unknown } | undefined) ??
                {};
              handleConfigChange({
                [setting.configKey]: { ...cv, enabled },
              });
            }}
            sortableProps={sortableProps}
          />
        );
      }}
    />
  );
};

export const WeatherSettings = ({
  widgetId = SETTING_ID,
}: {
  widgetId?: string;
}) => {
  const t = useT('widgets/weather');
  const { currentDashboard } = useDashboard();
  const savedSettings = currentDashboard?.widgets.find(
    (w) => w.id === widgetId
  ) as WeatherWidgetSettings | undefined;
  const initialConfig =
    (savedSettings?.config as WeatherWidgetSettings['config']) ?? defaultConfig;
  const settings: WeatherWidgetSettings = {
    enabled: savedSettings?.enabled ?? false,
    config: initialConfig,
  };

  const [itemsOrder, setItemsOrder] = useState(() =>
    getItemsOrder(initialConfig.displayOrder)
  );

  const [activeTab, setActiveTab] = useStoredTab('weatherTab', [
    'display',
    'options',
    'visibility',
  ]);

  if (!currentDashboard) {
    return <>{t('common:action.loading')}</>;
  }

  // Render settings using the BaseSettingsSection helper.
  // Children is provided as a function which receives `handleConfigChange`.
  return (
    <BaseSettingsSection
      title={t('settings.page.title')}
      description={t('settings.page.description')}
      settings={settings}
      widgetId={widgetId}
    >
      {(handleConfigChange) => {
        const handleDisplayOrderChange = (newOrder: string[]) => {
          setItemsOrder(newOrder);
          handleConfigChange({ displayOrder: newOrder });
        };

        return (
          <SettingProps
            widget={SETTING_ID}
            config={settings.config}
            onChange={handleConfigChange}
          >
            <div className="space-y-4">
              <SettingsTabBar>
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
                  id="visibility"
                  activeTab={activeTab}
                  setActiveTab={setActiveTab}
                >
                  {t('common:settingsPage.tab.visibility')}
                </TabButton>
              </SettingsTabBar>

              <div>
                {activeTab === 'display' && (
                  <>
                    <SettingsSection
                      title={t('common:settingsPage.display')}
                      scaleWidgetId={widgetId}
                    >
                      <h4 className="text-md font-medium text-slate-200">
                        {t('common:settingsPage.displayOrder')}
                      </h4>
                      <DisplaySettingsList
                        itemsOrder={itemsOrder}
                        onReorder={handleDisplayOrderChange}
                        settings={settings}
                        handleConfigChange={handleConfigChange}
                      />

                      <SettingActionButton
                        label={t('common:settingsPage.resetToDefaultOrder')}
                        onClick={() => {
                          const defaultOrder = sortableSettings.map(
                            (s) => s.id
                          );
                          setItemsOrder(defaultOrder);
                          handleConfigChange({ displayOrder: defaultOrder });
                        }}
                      />
                    </SettingsSection>
                  </>
                )}

                {activeTab === 'options' && (
                  <SettingsSection title={t('common:settingsPage.options')}>
                    <SettingProp path="background.opacity" />

                    <SettingProp path="layout" />

                    {settings.config.layout === 'horizontal' && (
                      <SettingProp path="horizontalMode" />
                    )}

                    <SettingProp path="units" />
                  </SettingsSection>
                )}

                {activeTab === 'visibility' && (
                  <SettingsSection
                    title={t('common:settingsPage.sessionVisibility')}
                  >
                    <SessionVisibility
                      sessionVisibility={settings.config.sessionVisibility}
                      handleConfigChange={handleConfigChange}
                    />

                    <SettingDivider />

                    <SettingProp path="showOnlyWhenOnTrack" />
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
