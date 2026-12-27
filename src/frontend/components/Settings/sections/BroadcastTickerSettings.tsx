import { ManufacturerLogoStyleRow } from '../components/ManufacturerLogoStyleRow';
import { BaseSettingsSection } from '../components/BaseSettingsSection';
import { BroadcastModuleDescription } from './BroadcastModuleDescription';
import { changeMarker } from '../components/ChangedMark';
import { SettingsSection } from '../components/SettingSection';
import { SettingSliderRow } from '../components/SettingSliderRow';
import { SettingToggleRow } from '../components/SettingToggleRow';
import { SessionVisibility } from '../components/SessionVisibility';
import { TabButton } from '../components/TabButton';
import { SettingsTabBar } from '../components/SettingsTabBar';
import { useStoredTab } from '../hooks/useStoredTab';
import { useT } from '@irdashies/i18n';
import { useDashboard } from '@irdashies/context';
import { getWidgetDefaultConfig } from '@irdashies/types';
import type { BroadcastTickerWidgetSettings } from '@irdashies/types';

const SETTING_ID = 'broadcastticker';

const defaultConfig = getWidgetDefaultConfig('broadcastticker');

type ModuleTab = 'options' | 'visibility';

const TABS: { id: ModuleTab; labelKey: string }[] = [
  { id: 'options', labelKey: 'common:settingsPage.tab.options' },
  { id: 'visibility', labelKey: 'common:settingsPage.tab.visibility' },
];

const TAB_IDS = TABS.map((tab) => tab.id);

export const BroadcastTickerSettings = ({ obsUrl }: { obsUrl?: string }) => {
  const t = useT('widgets/broadcastticker');
  const { currentDashboard } = useDashboard();
  const savedSettings = currentDashboard?.widgets.find(
    (w) => w.id === SETTING_ID
  ) as BroadcastTickerWidgetSettings | undefined;

  const settings: BroadcastTickerWidgetSettings = {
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
        const markFade = changeMarker(
          config.translucent,
          defaultConfig.translucent,
          (c) =>
            handleConfigChange({ translucent: { ...config.translucent, ...c } })
        );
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
                  ['manufacturerLogoStyle'],
                  <ManufacturerLogoStyleRow
                    value={settings.config.manufacturerLogoStyle}
                    onChange={(manufacturerLogoStyle) =>
                      handleConfigChange({ manufacturerLogoStyle })
                    }
                  />
                )}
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
                {markFade(
                  ['enabled'],
                  <SettingToggleRow
                    title={t('common:settingsPage.translucent')}
                    description={t('settings.translucent.description')}
                    enabled={config.translucent.enabled}
                    onToggle={(v) =>
                      handleConfigChange({
                        translucent: { ...config.translucent, enabled: v },
                      })
                    }
                  />
                )}
                {config.translucent.enabled &&
                  markFade(
                    ['opacity'],
                    <SettingSliderRow
                      title={t('common:settingsPage.widgetOpacity')}
                      value={config.translucent.opacity}
                      units="%"
                      min={20}
                      max={100}
                      step={5}
                      onChange={(v) =>
                        handleConfigChange({
                          translucent: { ...config.translucent, opacity: v },
                        })
                      }
                    />
                  )}
                {mark(
                  ['secondsPerEntry'],
                  <SettingSliderRow
                    title={t('settings.secondsPerCar')}
                    value={config.secondsPerEntry}
                    units={t('common:unit.second')}
                    min={1}
                    max={10}
                    step={0.5}
                    onChange={(v) => handleConfigChange({ secondsPerEntry: v })}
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
