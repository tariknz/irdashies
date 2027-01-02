import { useStoredTab } from '../hooks/useStoredTab';
import { BaseSettingsSection } from '../components/BaseSettingsSection';
import { BattleWidgetSettings, getWidgetDefaultConfig } from '@irdashies/types';
import { useDashboard } from '@irdashies/context';
import { useT } from '@irdashies/i18n';
import { TabButton } from '../components/TabButton';
import { SettingsTabBar } from '../components/SettingsTabBar';
import { SortableList } from '../../SortableList';
import { DraggableSettingItem } from '../components/DraggableSettingItem';
import { SessionVisibility } from '../components/SessionVisibility';
import { SettingDivider } from '../components/SettingDivider';
import { SettingsSection } from '../components/SettingSection';
import { SettingProps, settingPropFor } from '../components/SettingProp';

const SETTING_ID = 'battle';
const SettingProp = settingPropFor(SETTING_ID);

interface SortableSetting {
  id: string;
  labelKey: string;
  configKey: keyof BattleWidgetSettings['config'];
  hasSubSetting?: boolean;
}

const sortableSettings: SortableSetting[] = [
  {
    id: 'position',
    labelKey: 'common:settingsPage.position',
    configKey: 'position',
  },
  {
    id: 'carNumber',
    labelKey: 'common:settingsPage.carNumber',
    configKey: 'carNumber',
  },
  {
    id: 'driverName',
    labelKey: 'common:settingsPage.driverName',
    configKey: 'driverName',
  },
  { id: 'stint', labelKey: 'settings.item.stint', configKey: 'stint' },
  {
    id: 'lastTime',
    labelKey: 'common:settingsPage.lastTime',
    configKey: 'lastTime',
    hasSubSetting: true,
  },
  {
    id: 'speed',
    labelKey: 'common:settingsPage.speed',
    configKey: 'speed',
    hasSubSetting: true,
  },
  {
    id: 'gap',
    labelKey: 'settings.item.gapPrevDelta',
    configKey: 'gap',
    hasSubSetting: true,
  },
];

const defaultConfig = getWidgetDefaultConfig('battle');

interface DisplaySettingsListProps {
  itemsOrder: string[];
  onReorder: (newOrder: string[]) => void;
  settings: BattleWidgetSettings;
  handleConfigChange: (
    changes: Partial<BattleWidgetSettings['config']>
  ) => void;
}

const DisplaySettingsList = ({
  itemsOrder,
  onReorder,
  settings,
  handleConfigChange,
}: DisplaySettingsListProps) => {
  const t = useT('widgets/battle');
  const items = itemsOrder
    .map((id) => sortableSettings.find((s) => s.id === id))
    .filter((s): s is SortableSetting => s != null);

  return (
    <SortableList
      items={items}
      onReorder={(newItems) => onReorder(newItems.map((i) => i.id))}
      renderItem={(setting, sortableProps) => {
        const configValue = settings.config[setting.configKey];
        const isEnabled = (configValue as { enabled: boolean }).enabled;

        return (
          <DraggableSettingItem
            key={setting.id}
            label={t(setting.labelKey)}
            enabled={isEnabled}
            onToggle={(enabled) => {
              const cv = settings.config[setting.configKey] as {
                enabled: boolean;
                [key: string]: unknown;
              };
              handleConfigChange({
                [setting.configKey]: { ...cv, enabled },
              });
            }}
            sortableProps={sortableProps}
          >
            {setting.hasSubSetting &&
              setting.configKey === 'lastTime' &&
              settings.config.lastTime.enabled && (
                <SettingProp path="lastTime.timeFormat" variant="compact" />
              )}
            {setting.hasSubSetting &&
              setting.configKey === 'speed' &&
              settings.config.speed.enabled && (
                <SettingProp path="speed.unit" variant="compact" />
              )}
            {setting.hasSubSetting &&
              setting.configKey === 'gap' &&
              settings.config.gap.enabled && (
                <SettingProp path="gap.decimalPlaces" variant="compact" />
              )}
          </DraggableSettingItem>
        );
      }}
    />
  );
};

export const BattleSettings = ({
  widgetId = SETTING_ID,
}: {
  widgetId?: string;
}) => {
  const t = useT('widgets/battle');
  const { currentDashboard } = useDashboard();

  const savedSettings = currentDashboard?.widgets.find(
    (w) => w.id === widgetId
  ) as BattleWidgetSettings | undefined;

  const settings: BattleWidgetSettings = {
    id: SETTING_ID,
    enabled: savedSettings?.enabled ?? false,
    config:
      (savedSettings?.config as BattleWidgetSettings['config']) ??
      defaultConfig,
  };

  const [activeTab, setActiveTab] = useStoredTab('battleTab', [
    'display',
    'options',
    'visibility',
  ]);

  if (!currentDashboard) return <>{t('common:action.loading')}</>;

  return (
    <BaseSettingsSection
      title={t('settings.page.title')}
      description={t('settings.page.description')}
      settings={settings as BattleWidgetSettings}
      widgetId={widgetId}
    >
      {(handleConfigChange) => (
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
                      {t('common:settingsPage.columns')}
                    </h4>
                    <DisplaySettingsList
                      itemsOrder={
                        settings.config.displayOrder ??
                        defaultConfig.displayOrder
                      }
                      onReorder={(newOrder) =>
                        handleConfigChange({ displayOrder: newOrder })
                      }
                      settings={settings}
                      handleConfigChange={handleConfigChange}
                    />
                  </SettingsSection>
                </>
              )}

              {activeTab === 'options' && (
                <SettingsSection title={t('common:settingsPage.options')}>
                  <SettingProp path="background.opacity" />

                  <SettingDivider />

                  <SettingProp path="showOnlyWhenOnTrack" />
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
                </SettingsSection>
              )}
            </div>
          </div>
        </SettingProps>
      )}
    </BaseSettingsSection>
  );
};
