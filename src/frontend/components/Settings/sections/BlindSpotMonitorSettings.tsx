import { useStoredTab } from '../hooks/useStoredTab';
import { BaseSettingsSection } from '../components/BaseSettingsSection';
import { useDashboard } from '@irdashies/context';
import {
  BlindSpotMonitorWidgetSettings,
  getWidgetDefaultConfig,
} from '@irdashies/types';
import { SessionVisibility } from '../components/SessionVisibility';
import { TabButton } from '../components/TabButton';
import { SettingsTabBar } from '../components/SettingsTabBar';
import { SettingsSection } from '../components/SettingSection';
import { SettingDivider } from '../components/SettingDivider';
import { HIGHLIGHT_COLOR_PRESETS } from './GeneralSettings';
import { SettingProps, settingPropFor } from '../components/SettingProp';
import { useT } from '@irdashies/i18n';

const SETTING_ID = 'blindspotmonitor';
const SettingProp = settingPropFor(SETTING_ID);

const defaultConfig = getWidgetDefaultConfig('blindspotmonitor');

export const BlindSpotMonitorSettings = ({
  widgetId = SETTING_ID,
}: {
  widgetId?: string;
}) => {
  const t = useT('widgets/blindspotmonitor');
  const { currentDashboard } = useDashboard();
  const savedSettings = currentDashboard?.widgets.find(
    (w) => w.id === widgetId
  ) as BlindSpotMonitorWidgetSettings | undefined;
  const settings: BlindSpotMonitorWidgetSettings = {
    enabled: savedSettings?.enabled ?? false,
    config:
      (savedSettings?.config as BlindSpotMonitorWidgetSettings['config']) ??
      defaultConfig,
  };

  const [activeTab, setActiveTab] = useStoredTab('bsmTab', [
    'display',
    'options',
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
                    <SettingProp path="displayMode" />

                    {(settings.config.displayMode ?? 'standard') ===
                      'standard' && (
                      <>
                        <SettingProp path="background.opacity" />
                        <SettingProp path="width" />
                        <SettingProp path="borderSize" />
                        <div className="flex items-center justify-between gap-4 py-2">
                          <div>
                            <p className="text-sm font-medium text-slate-200">
                              {t('settings.indicatorColor')}
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            <span
                              className="rounded border-2"
                              style={{
                                width: '20px',
                                height: '20px',
                                backgroundColor: `#${(settings.config.indicatorColor ?? 16096779).toString(16).padStart(6, '0')}`,
                                borderColor: `#${(settings.config.indicatorColor ?? 16096779).toString(16).padStart(6, '0')}`,
                              }}
                            />
                            <select
                              value={settings.config.indicatorColor ?? 16096779}
                              onChange={(e) =>
                                handleConfigChange({
                                  indicatorColor: parseInt(e.target.value),
                                })
                              }
                              className="settings-field"
                            >
                              {Array.from(
                                HIGHLIGHT_COLOR_PRESETS.entries()
                              ).map(([key, value]) => (
                                <option key={key} value={key}>
                                  {t(`common:color.${value.toLowerCase()}`)}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                      </>
                    )}

                    {settings.config.displayMode === 'simple' && (
                      <>
                        <SettingProp path="simpleSize" />
                        <SettingProp path="simpleVerticalPosition" />
                        <SettingProp path="simpleShowCount" />
                        <SettingDivider />
                        <SettingProp path="thresholdColorsEnabled" />
                        {!(settings.config.thresholdColorsEnabled ?? false) && (
                          <div className="flex items-center justify-between gap-4 py-2">
                            <div>
                              <p className="text-sm font-medium text-slate-200">
                                {t('settings.squareColour')}
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              <span
                                className="rounded border-2"
                                style={{
                                  width: '20px',
                                  height: '20px',
                                  backgroundColor: `#${(settings.config.indicatorColor ?? 16096779).toString(16).padStart(6, '0')}`,
                                  borderColor: `#${(settings.config.indicatorColor ?? 16096779).toString(16).padStart(6, '0')}`,
                                }}
                              />
                              <select
                                value={
                                  settings.config.indicatorColor ?? 16096779
                                }
                                onChange={(e) =>
                                  handleConfigChange({
                                    indicatorColor: parseInt(e.target.value),
                                  })
                                }
                                className="settings-field"
                              >
                                {Array.from(
                                  HIGHLIGHT_COLOR_PRESETS.entries()
                                ).map(([key, value]) => (
                                  <option key={key} value={key}>
                                    {t(`common:color.${value.toLowerCase()}`)}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>
                        )}
                        {(settings.config.thresholdColorsEnabled ?? false) && (
                          <>
                            <div className="flex items-center justify-between gap-4 py-2">
                              <p className="text-sm text-slate-400">
                                {t('settings.oneCarColour')}
                              </p>
                              <div className="flex items-center gap-2">
                                <span
                                  className="rounded border-2"
                                  style={{
                                    width: '20px',
                                    height: '20px',
                                    backgroundColor: `#${(settings.config.thresholdColor1 ?? 16096779).toString(16).padStart(6, '0')}`,
                                    borderColor: `#${(settings.config.thresholdColor1 ?? 16096779).toString(16).padStart(6, '0')}`,
                                  }}
                                />
                                <select
                                  value={
                                    settings.config.thresholdColor1 ?? 16096779
                                  }
                                  onChange={(e) =>
                                    handleConfigChange({
                                      thresholdColor1: parseInt(e.target.value),
                                    })
                                  }
                                  className="settings-field"
                                >
                                  {Array.from(
                                    HIGHLIGHT_COLOR_PRESETS.entries()
                                  ).map(([key, value]) => (
                                    <option key={key} value={key}>
                                      {t(`common:color.${value.toLowerCase()}`)}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </div>
                            <div className="flex items-center justify-between gap-4 py-2">
                              <p className="text-sm text-slate-400">
                                {t('settings.twoCarsColour')}
                              </p>
                              <div className="flex items-center gap-2">
                                <span
                                  className="rounded border-2"
                                  style={{
                                    width: '20px',
                                    height: '20px',
                                    backgroundColor: `#${(settings.config.thresholdColor2 ?? 15680580).toString(16).padStart(6, '0')}`,
                                    borderColor: `#${(settings.config.thresholdColor2 ?? 15680580).toString(16).padStart(6, '0')}`,
                                  }}
                                />
                                <select
                                  value={
                                    settings.config.thresholdColor2 ?? 15680580
                                  }
                                  onChange={(e) =>
                                    handleConfigChange({
                                      thresholdColor2: parseInt(e.target.value),
                                    })
                                  }
                                  className="settings-field"
                                >
                                  {Array.from(
                                    HIGHLIGHT_COLOR_PRESETS.entries()
                                  ).map(([key, value]) => (
                                    <option key={key} value={key}>
                                      {t(`common:color.${value.toLowerCase()}`)}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </div>
                          </>
                        )}
                      </>
                    )}
                  </SettingsSection>
                </>
              )}

              {activeTab === 'options' && (
                <SettingsSection title={t('common:settingsPage.options')}>
                  <SettingProp path="distAhead" />

                  <SettingProp path="distBehind" />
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
