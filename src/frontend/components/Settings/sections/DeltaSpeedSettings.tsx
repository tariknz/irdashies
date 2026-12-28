import { useStoredTab } from '../hooks/useStoredTab';
import { BaseSettingsSection } from '../components/BaseSettingsSection';
import {
  DeltaSpeedWidgetSettings,
  getWidgetDefaultConfig,
} from '@irdashies/types';
import { useDashboard } from '@irdashies/context';
import { useT } from '@irdashies/i18n';
import { TabButton } from '../components/TabButton';
import { SettingsTabBar } from '../components/SettingsTabBar';
import { SessionVisibility } from '../components/SessionVisibility';
import { SettingsSection } from '../components/SettingSection';
import { SettingDivider } from '../components/SettingDivider';
import { SettingSelectRow } from '../components/SettingSelectRow';
import { SettingProps, settingPropFor } from '../components/SettingProp';

const SETTING_ID = 'deltaspeed';
const SettingProp = settingPropFor(SETTING_ID);

const defaultConfig = getWidgetDefaultConfig('deltaspeed');

export const DeltaSpeedSettings = ({
  widgetId = SETTING_ID,
}: {
  widgetId?: string;
}) => {
  const t = useT('widgets/deltaspeed');
  const { currentDashboard } = useDashboard();

  const savedSettings = currentDashboard?.widgets.find(
    (w) => w.id === widgetId
  ) as DeltaSpeedWidgetSettings | undefined;

  const settings: DeltaSpeedWidgetSettings = {
    id: SETTING_ID,
    enabled: savedSettings?.enabled ?? false,
    config:
      (savedSettings?.config as DeltaSpeedWidgetSettings['config']) ??
      defaultConfig,
  };

  const [activeTab, setActiveTab] = useStoredTab('deltaSpeedTab', [
    'options',
    'visibility',
  ]);

  if (!currentDashboard) return <>{t('common:action.loading')}</>;

  return (
    <BaseSettingsSection
      title={t('settings.page.title')}
      description={t('settings.page.description')}
      settings={settings as DeltaSpeedWidgetSettings}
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
                    <SettingSelectRow
                      title={t('common:settingsPage.units')}
                      description={t('settings.units.description')}
                      value={settings.config.unit ?? 'km/h'}
                      options={[
                        {
                          label: t('common:unit.kilometresPerHour'),
                          value: 'km/h',
                        },
                        { label: t('common:unit.milesPerHour'), value: 'mph' },
                        { label: t('common:settingsPage.auto'), value: 'auto' },
                      ]}
                      onChange={(v) => handleConfigChange({ unit: v })}
                    />
                    <SettingProp path="scaleKph" />
                    <SettingProp path="scaleMph" />
                    <SettingProp path="capKph" />
                    <SettingProp path="capMph" />
                    <SettingProp path="updateThresholdKph" />
                    <SettingProp path="updateThresholdMph" />
                    <SettingProp path="showNumber" />
                    <SettingProp path="showCornerSpeeds" />
                    {settings.config.showCornerSpeeds && (
                      <SettingProp path="cornerSpeedsColorComparison" />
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
