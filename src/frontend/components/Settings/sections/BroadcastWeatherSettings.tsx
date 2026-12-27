import { BaseSettingsSection } from '../components/BaseSettingsSection';
import { BroadcastModuleDescription } from './BroadcastModuleDescription';
import { changeMarker } from '../components/ChangedMark';
import { SettingsSection } from '../components/SettingSection';
import { SettingSliderRow } from '../components/SettingSliderRow';
import { SessionVisibility } from '../components/SessionVisibility';
import { TabButton } from '../components/TabButton';
import { SettingsTabBar } from '../components/SettingsTabBar';
import { useStoredTab } from '../hooks/useStoredTab';
import { useT } from '@irdashies/i18n';
import { useDashboard } from '@irdashies/context';
import { getWidgetDefaultConfig } from '@irdashies/types';
import type { BroadcastWeatherWidgetSettings } from '@irdashies/types';

const SETTING_ID = 'broadcastweather';

const defaultConfig = getWidgetDefaultConfig('broadcastweather');

type ModuleTab = 'options' | 'visibility';

const TABS: { id: ModuleTab; labelKey: string }[] = [
  { id: 'options', labelKey: 'common:settingsPage.tab.options' },
  { id: 'visibility', labelKey: 'common:settingsPage.tab.visibility' },
];

const TAB_IDS = TABS.map((tab) => tab.id);

export const BroadcastWeatherSettings = ({ obsUrl }: { obsUrl?: string }) => {
  const t = useT('widgets/broadcastweather');
  const { currentDashboard } = useDashboard();
  const savedSettings = currentDashboard?.widgets.find(
    (w) => w.id === SETTING_ID
  ) as BroadcastWeatherWidgetSettings | undefined;

  const settings: BroadcastWeatherWidgetSettings = {
    enabled: savedSettings?.enabled ?? false,
    config: { ...defaultConfig, ...savedSettings?.config },
  };
  const [tab, setTab] = useStoredTab(`${SETTING_ID}Tab`, TAB_IDS);

  if (!currentDashboard) {
    return <>{t('common:action.loading')}</>;
  }

  const { config } = settings;

  return (
    <BaseSettingsSection
      disableInternalScroll
      title={t('settings.page.title')}
      description={
        <BroadcastModuleDescription obsUrl={obsUrl}>
          {t('settings.page.description')}
        </BroadcastModuleDescription>
      }
      settings={settings}
      widgetId={SETTING_ID}
    >
      {(handleConfigChange) => {
        const mark = changeMarker(config, defaultConfig, handleConfigChange);
        return (
          <div className="space-y-4">
            <SettingsTabBar>
              {TABS.map(({ id, labelKey }) => (
                <TabButton
                  key={id}
                  id={id}
                  activeTab={tab}
                  setActiveTab={setTab}
                >
                  {t(labelKey)}
                </TabButton>
              ))}
            </SettingsTabBar>

            {tab === 'options' && (
              <SettingsSection
                title={t('common:settingsPage.widgetOptions')}
                scaleWidgetId={SETTING_ID}
              >
                {mark(
                  ['background'],
                  <SettingSliderRow
                    title={t('common:settingsPage.backgroundOpacity')}
                    value={config.background.opacity}
                    units="%"
                    min={0}
                    max={100}
                    step={1}
                    onChange={(v) =>
                      handleConfigChange({ background: { opacity: v } })
                    }
                  />
                )}
                {mark(
                  ['intervalMinutes'],
                  <SettingSliderRow
                    title={t('settings.alsoEvery')}
                    value={config.intervalMinutes}
                    units={t('common:unit.minute')}
                    min={0}
                    max={30}
                    step={1}
                    onChange={(v) => handleConfigChange({ intervalMinutes: v })}
                  />
                )}
                {mark(
                  ['showSeconds'],
                  <SettingSliderRow
                    title={t('settings.showFor')}
                    value={config.showSeconds}
                    units={t('common:unit.second')}
                    min={5}
                    max={30}
                    step={1}
                    onChange={(v) => handleConfigChange({ showSeconds: v })}
                  />
                )}
              </SettingsSection>
            )}

            {tab === 'visibility' && (
              <SettingsSection title={t('common:settingsPage.visibility')}>
                {mark(
                  ['sessionVisibility'],
                  <SessionVisibility
                    sessionVisibility={config.sessionVisibility}
                    handleConfigChange={handleConfigChange}
                  />
                )}
              </SettingsSection>
            )}
          </div>
        );
      }}
    </BaseSettingsSection>
  );
};
