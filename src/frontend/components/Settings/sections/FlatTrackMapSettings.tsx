import { useStoredTab } from '../hooks/useStoredTab';
import { BaseSettingsSection } from '../components/BaseSettingsSection';
import { useDashboard } from '@irdashies/context';
import { TabButton } from '../components/TabButton';
import { SettingsTabBar } from '../components/SettingsTabBar';
import {
  FlatTrackMapWidgetSettings,
  getWidgetDefaultConfig,
} from '@irdashies/types';
import { SessionVisibility } from '../components/SessionVisibility';
import { SettingsSection } from '../components/SettingSection';
import { SettingDivider } from '../components/SettingDivider';
import { SettingToggleRow } from '../components/SettingToggleRow';
import { SettingProps, settingPropFor } from '../components/SettingProp';
import { useT } from '@irdashies/i18n';

const SETTING_ID = 'flatmap';
const SettingProp = settingPropFor(SETTING_ID);

const defaultConfig = getWidgetDefaultConfig('flatmap');

export const FlatTrackMapSettings = ({
  widgetId = SETTING_ID,
}: {
  widgetId?: string;
}) => {
  const t = useT('widgets/flatmap');
  const { currentDashboard } = useDashboard();
  const savedSettings = currentDashboard?.widgets.find(
    (w) => w.id === widgetId
  ) as FlatTrackMapWidgetSettings | undefined;
  const settings: FlatTrackMapWidgetSettings = {
    enabled:
      currentDashboard?.widgets.find((w) => w.id === widgetId)?.enabled ??
      false,
    config:
      (savedSettings?.config as FlatTrackMapWidgetSettings['config']) ??
      defaultConfig,
  };

  const [activeTab, setActiveTab] = useStoredTab('flatTrackMapTab', [
    'track',
    'drivers',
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
                id="track"
                activeTab={activeTab}
                setActiveTab={setActiveTab}
              >
                {t('common:settingsPage.tab.track')}
              </TabButton>
              <TabButton
                id="drivers"
                activeTab={activeTab}
                setActiveTab={setActiveTab}
              >
                {t('common:settingsPage.tab.drivers')}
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
              {activeTab === 'track' && (
                <>
                  <SettingsSection
                    title={t('common:settingsPage.trackSettings')}
                    scaleWidgetId={widgetId}
                  >
                    <SettingProp path="trackLineWidth" />

                    <SettingProp path="trackOutlineWidth" />

                    <SettingProp path="invertTrackColors" />

                    <SettingDivider />

                    <SettingToggleRow
                      title="Pit Exit Estimate"
                      description="Show where you would rejoin, and the likely range, if you pitted now. Learns from every stop it sees, so it improves over a race and between races."
                      enabled={
                        settings.config.pitExitEstimate?.enabled ?? false
                      }
                      onToggle={(newValue) =>
                        handleConfigChange({
                          pitExitEstimate: {
                            showWhen:
                              settings.config.pitExitEstimate?.showWhen ??
                              'always',
                            enabled: newValue,
                          },
                        })
                      }
                    />

                    {settings.config.pitExitEstimate?.enabled && (
                      <SettingsSection>
                        <SettingProp path="pitExitEstimate.showWhen" />
                      </SettingsSection>
                    )}
                  </SettingsSection>
                </>
              )}

              {activeTab === 'drivers' && (
                <SettingsSection title={t('common:settingsPage.driverCircles')}>
                  <SettingProp path="showCarNumbers" />

                  {settings.config.showCarNumbers && (
                    <SettingsSection>
                      <SettingProp path="displayMode" />
                    </SettingsSection>
                  )}

                  <SettingProp path="driverCircleSize" />

                  <SettingProp path="playerCircleSize" />

                  <SettingProp path="trackmapFontSize" />

                  <SettingProp path="useHighlightColor" />

                  <SettingProp path="invertLeaderColor" />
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
