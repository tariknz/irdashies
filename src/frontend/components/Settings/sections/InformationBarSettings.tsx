import { ManufacturerLogoStyleRow } from '../components/ManufacturerLogoStyleRow';
import { useStoredTab } from '../hooks/useStoredTab';
import { BaseSettingsSection } from '../components/BaseSettingsSection';
import {
  InformationBarWidgetSettings,
  getWidgetDefaultConfig,
} from '@irdashies/types';
import { useDashboard } from '@irdashies/context';
import { useT } from '@irdashies/i18n';
import { TabButton } from '../components/TabButton';
import { SettingsTabBar } from '../components/SettingsTabBar';
import { SettingsSection } from '../components/SettingSection';
import { SettingActionButton } from '../components/SettingActionButton';
import {
  SessionBarItemsList,
  SessionBarItemConfig,
} from '../components/SessionBarItemsList';
import { SessionVisibility } from '../components/SessionVisibility';
import { DEFAULT_SESSION_BAR_DISPLAY_ORDER } from '@irdashies/types';
import { SettingDivider } from '../components/SettingDivider';
import { SettingProps, settingPropFor } from '../components/SettingProp';

const SettingProp = settingPropFor('infobar');

const SETTING_ID = 'infobar';
const defaultConfig = getWidgetDefaultConfig('infobar');

export const InformationBarSettings = ({
  widgetId = SETTING_ID,
}: {
  widgetId?: string;
}) => {
  const t = useT('widgets/infobar');
  const { currentDashboard } = useDashboard();
  const savedSettings = currentDashboard?.widgets.find(
    (w) => w.id === widgetId
  ) as InformationBarWidgetSettings | undefined;

  const settings: InformationBarWidgetSettings = {
    enabled: savedSettings?.enabled ?? true,
    config:
      (savedSettings?.config as InformationBarWidgetSettings['config']) ??
      defaultConfig,
  };

  const [activeTab, setActiveTab] = useStoredTab('infobarTab', [
    'display',
    'styling',
    'visibility',
  ]);

  if (!currentDashboard) {
    return <>{t('common:action.loading')}</>;
  }

  return (
    <BaseSettingsSection
      title={t('settings.page.title')}
      description={t('settings.page.description')}
      settings={settings}
      widgetId={widgetId}
    >
      {(handleConfigChange) => (
        <SettingProps
          widget="infobar"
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
                id="styling"
                activeTab={activeTab}
                setActiveTab={setActiveTab}
              >
                {t('common:settingsPage.tab.styling')}
              </TabButton>
              <TabButton
                id="visibility"
                activeTab={activeTab}
                setActiveTab={setActiveTab}
              >
                {t('common:settingsPage.tab.visibility')}
              </TabButton>
            </SettingsTabBar>

            <div className="pt-4 space-y-4">
              {activeTab === 'display' && (
                <>
                  <SettingsSection
                    title={t('common:settingsPage.display')}
                    scaleWidgetId={widgetId}
                  >
                    <h4 className="text-md font-medium text-slate-200">
                      {t('common:settingsPage.displayOrder')}
                    </h4>
                    <p className="text-xs text-slate-400 px-4 mb-4">
                      {t('settings.displayOrder.description')}
                    </p>
                    <SessionBarItemsList
                      manufacturerLogoStyleRow={
                        <ManufacturerLogoStyleRow
                          value={settings.config.manufacturerLogoStyle}
                          onChange={(manufacturerLogoStyle) =>
                            handleConfigChange({ manufacturerLogoStyle })
                          }
                        />
                      }
                      items={settings.config.displayOrder}
                      onReorder={(newOrder) =>
                        handleConfigChange({ displayOrder: newOrder })
                      }
                      getItemConfig={(id) => {
                        const item =
                          settings.config[id as keyof typeof settings.config];
                        if (
                          typeof item === 'object' &&
                          item !== null &&
                          'enabled' in item
                        ) {
                          return item as SessionBarItemConfig;
                        }
                        return undefined;
                      }}
                      updateItemConfig={(id, config) => {
                        const item =
                          settings.config[id as keyof typeof settings.config];
                        if (
                          typeof item === 'object' &&
                          item !== null &&
                          'enabled' in item
                        ) {
                          handleConfigChange({
                            [id]: {
                              ...(item as SessionBarItemConfig),
                              ...config,
                            },
                          });
                        }
                      }}
                    />
                    <div className="mt-4">
                      <SettingActionButton
                        label={t('common:settingsPage.resetToDefaultOrder')}
                        onClick={() =>
                          handleConfigChange({
                            displayOrder: [
                              ...DEFAULT_SESSION_BAR_DISPLAY_ORDER,
                            ],
                          })
                        }
                      />
                    </div>
                  </SettingsSection>
                </>
              )}

              {activeTab === 'styling' && (
                <SettingsSection title={t('common:settingsPage.background')}>
                  <SettingProp path="background.opacity" />
                  <SettingProp path="foreground.opacity" />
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
      )}
    </BaseSettingsSection>
  );
};
