import { useStoredTab } from '../hooks/useStoredTab';
import { BaseSettingsSection } from '../components/BaseSettingsSection';
import { TabButton } from '../components/TabButton';
import { SettingsTabBar } from '../components/SettingsTabBar';
import type { PitlaneHelperWidgetSettings } from '@irdashies/types';
import { getWidgetDefaultConfig } from '@irdashies/types';
import { useDashboard } from '@irdashies/context';
import { useT } from '@irdashies/i18n';
import { SettingsSection } from '../components/SettingSection';
import { SettingToggleRow } from '../components/SettingToggleRow';
import { SessionVisibility } from '../components/SessionVisibility';
import { SettingProps, settingPropFor } from '../components/SettingProp';
import { PitLaneCalibrationSettings } from '../components/PitLaneCalibrationSettings';

const SETTING_ID = 'pitlanehelper';
const SettingProp = settingPropFor(SETTING_ID);

const defaultConfig = getWidgetDefaultConfig('pitlanehelper');

export const PitlaneHelperSettings = ({
  widgetId = SETTING_ID,
}: {
  widgetId?: string;
}) => {
  const t = useT('widgets/pitlanehelper');
  const { currentDashboard } = useDashboard();
  const savedSettings = currentDashboard?.widgets.find(
    (w) => w.id === widgetId
  ) as PitlaneHelperWidgetSettings | undefined;

  const settings: PitlaneHelperWidgetSettings = {
    enabled: savedSettings?.enabled ?? false,
    config:
      (savedSettings?.config as PitlaneHelperWidgetSettings['config']) ??
      defaultConfig,
  };

  const [activeTab, setActiveTab] = useStoredTab('pitLaneTab', [
    'options',
    'visibility',
    'calibration',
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
              <TabButton
                id="calibration"
                activeTab={activeTab}
                setActiveTab={setActiveTab}
              >
                {t('settings.tab.calibration')}
              </TabButton>
            </SettingsTabBar>

            <div>
              {activeTab === 'options' && (
                <>
                  <SettingsSection
                    title={t('common:settingsPage.widgetOptions')}
                    scaleWidgetId={widgetId}
                  >
                    <SettingToggleRow
                      title={t('settings.showWhenApproachingPit.title')}
                      description={t(
                        'settings.showWhenApproachingPit.description'
                      )}
                      enabled={settings.config.showMode === 'approaching'}
                      onToggle={(enabled) =>
                        handleConfigChange({
                          showMode: enabled ? 'approaching' : 'onPitRoad',
                        })
                      }
                    />

                    {settings.config.showMode === 'approaching' && (
                      <SettingsSection>
                        <SettingProp path="approachDistance" />
                      </SettingsSection>
                    )}

                    <SettingProp path="showSpeedSummary" />

                    {settings.config.showSpeedSummary && (
                      <SettingsSection>
                        <SettingProp path="showSpeedDelta" />

                        <SettingProp path="speedLimitStyle" />

                        <SettingProp path="speedUnit" />
                      </SettingsSection>
                    )}

                    <SettingProp path="showSpeedBar" />

                    {settings.config.showSpeedBar && (
                      <SettingsSection>
                        <SettingProp path="speedBarOrientation" />
                      </SettingsSection>
                    )}

                    <SettingProp path="showProgressBar" />

                    {settings.config.showProgressBar && (
                      <SettingsSection>
                        <SettingProp path="progressBarOrientation" />

                        <SettingProp path="showPastPitBox" />
                      </SettingsSection>
                    )}

                    <SettingProp path="background.opacity" />
                  </SettingsSection>

                  <SettingsSection title={t('settings.warnings')}>
                    <SettingProp path="enablePitLimiterWarning" />

                    <SettingProp path="showPitlaneTraffic" />

                    <SettingProp path="enableEarlyPitboxWarning" />

                    {settings.config.enableEarlyPitboxWarning && (
                      <SettingsSection>
                        <SettingProp path="earlyPitboxThreshold" />
                      </SettingsSection>
                    )}
                  </SettingsSection>

                  <SettingsSection title={t('settings.pitExitInputs')}>
                    <SettingProp path="showPitExitInputs" />

                    {settings.config.showPitExitInputs && (
                      <SettingsSection>
                        <SettingToggleRow
                          title={t('settings.showThrottle')}
                          enabled={
                            settings.config.pitExitInputs?.throttle ?? true
                          }
                          onToggle={(newValue) =>
                            handleConfigChange({
                              pitExitInputs: {
                                clutch:
                                  settings.config.pitExitInputs?.clutch ?? true,
                                throttle: newValue,
                              },
                            })
                          }
                        />
                        <SettingToggleRow
                          title={t('settings.showClutch')}
                          enabled={
                            settings.config.pitExitInputs?.clutch ?? true
                          }
                          onToggle={(newValue) =>
                            handleConfigChange({
                              pitExitInputs: {
                                throttle:
                                  settings.config.pitExitInputs?.throttle ??
                                  true,
                                clutch: newValue,
                              },
                            })
                          }
                        />
                        <SettingProp path="showInputsPhase" />
                      </SettingsSection>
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
                </SettingsSection>
              )}
              {activeTab === 'calibration' && <PitLaneCalibrationSettings />}
            </div>
          </div>
        </SettingProps>
      )}
    </BaseSettingsSection>
  );
};
