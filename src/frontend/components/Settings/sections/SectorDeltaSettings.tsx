import { useStoredTab } from '../hooks/useStoredTab';
import { BaseSettingsSection } from '../components/BaseSettingsSection';
import {
  SectorDeltaWidgetSettings,
  getWidgetDefaultConfig,
} from '@irdashies/types';
import { useDashboard } from '@irdashies/context';
import { useT } from '@irdashies/i18n';
import { TabButton } from '../components/TabButton';
import { SettingsTabBar } from '../components/SettingsTabBar';
import { SessionVisibility } from '../components/SessionVisibility';
import { SettingsSection } from '../components/SettingSection';
import { SettingToggleRow } from '../components/SettingToggleRow';
import { SettingDivider } from '../components/SettingDivider';
import { SettingSliderRow } from '../components/SettingSliderRow';
import { SettingProps, settingPropFor } from '../components/SettingProp';

const DEFAULT_GREEN = 0.5;
const DEFAULT_YELLOW = 1.0;

const SETTING_ID = 'sectordelta';
const SettingProp = settingPropFor(SETTING_ID);

const defaultConfig = getWidgetDefaultConfig('sectordelta');

export const SectorDeltaSettings = ({
  widgetId = SETTING_ID,
}: {
  widgetId?: string;
}) => {
  const t = useT('widgets/sectordelta');
  const { currentDashboard } = useDashboard();

  const savedSettings = currentDashboard?.widgets.find(
    (w) => w.id === widgetId
  ) as SectorDeltaWidgetSettings | undefined;

  const settings: SectorDeltaWidgetSettings = {
    id: SETTING_ID,
    enabled: savedSettings?.enabled ?? false,
    config:
      (savedSettings?.config as SectorDeltaWidgetSettings['config']) ??
      defaultConfig,
  };

  const [activeTab, setActiveTab] = useStoredTab('sectorDeltaTab', [
    'options',
    'visibility',
  ]);

  if (!currentDashboard) return <>{t('common:action.loading')}</>;

  return (
    <BaseSettingsSection
      title={t('settings.page.title')}
      description={t('settings.page.description')}
      settings={settings as SectorDeltaWidgetSettings}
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
              {activeTab === 'options' && (
                <>
                  <SettingsSection
                    title={t('common:settingsPage.display')}
                    scaleWidgetId={widgetId}
                  >
                    <SettingProp path="background.opacity" />
                    <SettingProp path="timeFormat" />
                    <SettingProp path="ghostComparison" />
                    <SettingProp path="trackIncidentSectors" />
                    <SettingProp path="alwaysScroll" />
                    <SettingToggleRow
                      title={t('settings.limitVisibleSectors.title')}
                      description={t(
                        'settings.limitVisibleSectors.description'
                      )}
                      enabled={settings.config.maxSectorsShown != null}
                      onToggle={(v) =>
                        handleConfigChange({
                          maxSectorsShown: v ? 5 : undefined,
                        })
                      }
                    />
                    {settings.config.maxSectorsShown != null && (
                      <SettingSliderRow
                        title={t('settings.maxSectorsShown.title')}
                        description={t('settings.maxSectorsShown.description')}
                        value={settings.config.maxSectorsShown}
                        min={3}
                        max={12}
                        step={1}
                        onChange={(v) =>
                          handleConfigChange({ maxSectorsShown: v })
                        }
                      />
                    )}
                  </SettingsSection>

                  <SettingDivider />

                  <SettingsSection title={t('settings.colorThresholds')}>
                    <SettingToggleRow
                      title={t('settings.customizeThresholds.title')}
                      description={t(
                        'settings.customizeThresholds.description'
                      )}
                      enabled={settings.config.thresholds != null}
                      onToggle={(v) =>
                        handleConfigChange({
                          thresholds: v
                            ? {
                                green:
                                  settings.config.thresholds?.green ??
                                  DEFAULT_GREEN,
                                yellow:
                                  settings.config.thresholds?.yellow ??
                                  DEFAULT_YELLOW,
                              }
                            : undefined,
                        })
                      }
                    />

                    {settings.config.thresholds != null && (
                      <>
                        <SettingSliderRow
                          title={t('settings.greenLimit.title')}
                          description={t('settings.greenLimit.description')}
                          value={
                            settings.config.thresholds.green ?? DEFAULT_GREEN
                          }
                          units="%"
                          min={0.1}
                          max={5}
                          step={0.1}
                          onChange={(v) => {
                            const currentYellow =
                              settings.config.thresholds?.yellow ??
                              DEFAULT_YELLOW;
                            const newYellow =
                              v >= currentYellow
                                ? Math.min(5, Math.round((v + 0.1) * 10) / 10)
                                : currentYellow;
                            handleConfigChange({
                              thresholds: {
                                ...settings.config.thresholds,
                                green: v,
                                yellow: newYellow,
                              },
                            });
                          }}
                        />
                        <SettingSliderRow
                          title={t('settings.yellowLimit.title')}
                          description={t('settings.yellowLimit.description')}
                          value={
                            settings.config.thresholds.yellow ?? DEFAULT_YELLOW
                          }
                          units="%"
                          min={0.1}
                          max={5}
                          step={0.1}
                          onChange={(v) => {
                            const currentGreen =
                              settings.config.thresholds?.green ??
                              DEFAULT_GREEN;
                            const newGreen =
                              v <= currentGreen
                                ? Math.max(0.1, Math.round((v - 0.1) * 10) / 10)
                                : currentGreen;
                            handleConfigChange({
                              thresholds: {
                                ...settings.config.thresholds,
                                green: newGreen,
                                yellow: v,
                              },
                            });
                          }}
                        />
                      </>
                    )}
                  </SettingsSection>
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
