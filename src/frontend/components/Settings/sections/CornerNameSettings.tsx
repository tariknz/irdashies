import { useStoredTab } from '../hooks/useStoredTab';
import { BaseSettingsSection } from '../components/BaseSettingsSection';
import {
  CornerNameWidgetSettings,
  getWidgetDefaultConfig,
} from '@irdashies/types';
import { useDashboard } from '@irdashies/context';
import { SettingsSection } from '../components/SettingSection';
import { SettingSliderRow } from '../components/SettingSliderRow';
import { SessionVisibility } from '../components/SessionVisibility';
import { TabButton } from '../components/TabButton';
import { SettingsTabBar } from '../components/SettingsTabBar';
import { SettingProps, settingPropFor } from '../components/SettingProp';
import { useT } from '@irdashies/i18n';

const SETTING_ID = 'cornername';
const SettingProp = settingPropFor(SETTING_ID);

const defaultConfig = getWidgetDefaultConfig('cornername');

export const CornerNameSettings = ({
  widgetId = SETTING_ID,
}: {
  widgetId?: string;
}) => {
  const t = useT('widgets/cornername');
  const { currentDashboard } = useDashboard();

  const savedSettings = currentDashboard?.widgets.find(
    (w) => w.id === widgetId
  ) as CornerNameWidgetSettings | undefined;

  const settings: CornerNameWidgetSettings = {
    enabled: savedSettings?.enabled ?? false,
    config:
      (savedSettings?.config as CornerNameWidgetSettings['config']) ??
      defaultConfig,
  };

  const [activeTab, setActiveTab] = useStoredTab('cornerNameTab', [
    'display',
    'styling',
    'visibility',
  ]);

  if (!currentDashboard) return <>{t('common:action.loading')}</>;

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
                id="styling"
                activeTab={activeTab}
                setActiveTab={setActiveTab}
              >
                {t('settings.tab.appearance')}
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
                    <SettingProp path="showCornerNumber" />
                    <SettingProp path="showProgressBar" />
                    <SettingProp path="showTrackPct" />
                  </SettingsSection>
                </>
              )}

              {activeTab === 'styling' && (
                <SettingsSection title={t('settings.appearance')}>
                  <SettingProp path="fontSize" />

                  <SettingSliderRow
                    title={t('settings.opacity.title')}
                    description={t(
                      'common:settingsPage.backgroundOpacity.description'
                    )}
                    value={Math.round(settings.config.opacity * 100)}
                    units="%"
                    min={20}
                    max={100}
                    step={5}
                    onChange={(v) => handleConfigChange({ opacity: v / 100 })}
                  />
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
