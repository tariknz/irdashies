import { useStoredTab } from '../hooks/useStoredTab';
import { BaseSettingsSection } from '../components/BaseSettingsSection';
import {
  LapTimeLogWidgetSettings,
  getWidgetDefaultConfig,
} from '@irdashies/types';
import { useDashboard } from '@irdashies/context';
import { useT } from '@irdashies/i18n';
import { SessionVisibility } from '../components/SessionVisibility';
import { TabButton } from '../components/TabButton';
import { SettingsTabBar } from '../components/SettingsTabBar';
import { SettingsSection } from '../components/SettingSection';
import { SettingDivider } from '../components/SettingDivider';
import { SettingProps, settingPropFor } from '../components/SettingProp';

const SETTING_ID = 'laptimelog';
const SettingProp = settingPropFor(SETTING_ID);

const defaultConfig = getWidgetDefaultConfig('laptimelog');

export const LapTimeLogSettings = ({
  widgetId = SETTING_ID,
}: {
  widgetId?: string;
}) => {
  const t = useT('widgets/laptimelog');
  const { currentDashboard } = useDashboard();
  const savedSettings = currentDashboard?.widgets.find(
    (w) => w.id === widgetId
  ) as LapTimeLogWidgetSettings | undefined;
  const settings: LapTimeLogWidgetSettings = {
    enabled: savedSettings?.enabled ?? false,
    config:
      (savedSettings?.config as LapTimeLogWidgetSettings['config']) ??
      defaultConfig,
  };

  const [activeTab, setActiveTab] = useStoredTab('lapTimeTab', [
    'options',
    'display',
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
                    <SettingProp path="showCurrentLap" />

                    <SettingProp path="showPredictedLap" />

                    <SettingProp path="showLastLap" />

                    <SettingProp path="showBestLap" />

                    <SettingProp path="showAllTimeLap" />

                    <SettingProp path="delta.enabled" />

                    {settings.config.delta?.enabled && (
                      <SettingsSection>
                        <SettingProp path="delta.method" />
                        <SettingProp path="delta.showOnCurrentLap" />
                      </SettingsSection>
                    )}

                    <SettingProp path="history.enabled" />

                    {settings.config.history?.enabled && (
                      <SettingsSection>
                        <SettingProp path="history.style" />

                        <SettingProp path="history.count" />

                        <SettingProp path="history.hidePittedLaps" />
                        <SettingProp path="history.hideCautionLaps" />
                      </SettingsSection>
                    )}
                  </SettingsSection>
                </>
              )}

              {activeTab === 'options' && (
                <SettingsSection title={t('common:settingsPage.options')}>
                  <SettingProp path="background.opacity" />

                  <SettingProp path="foreground.opacity" />

                  <SettingProp path="scale" />

                  <SettingProp path="reverse" />

                  <SettingProp path="alignment" />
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
