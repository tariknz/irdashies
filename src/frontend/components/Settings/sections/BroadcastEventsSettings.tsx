import { ManufacturerLogoStyleRow } from '../components/ManufacturerLogoStyleRow';
import { Fragment } from 'react';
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
import type {
  BroadcastEventsConfig,
  BroadcastEventsWidgetSettings,
} from '@irdashies/types';

const SETTING_ID = 'broadcastevents';

const defaultConfig = getWidgetDefaultConfig('broadcastevents');

const KIND_LABEL_KEYS: Record<keyof BroadcastEventsConfig['kinds'], string> = {
  crash: 'settings.event.crash',
  slowdown: 'settings.event.slowdown',
  offTrack: 'settings.event.offTrack',
  blackFlag: 'settings.event.blackFlag',
  yellow: 'settings.event.yellow',
  caution: 'settings.event.caution',
  fastestLap: 'settings.event.fastestLap',
  pitStop: 'settings.event.pitStop',
  meatball: 'settings.event.meatball',
  disqualified: 'settings.event.disqualified',
  finalLap: 'settings.event.finalLap',
  checkered: 'settings.event.checkered',
};

type ModuleTab = 'options' | 'events' | 'visibility';

const TABS: { id: ModuleTab; labelKey: string }[] = [
  { id: 'options', labelKey: 'common:settingsPage.tab.options' },
  { id: 'events', labelKey: 'settings.events.title' },
  { id: 'visibility', labelKey: 'common:settingsPage.tab.visibility' },
];

const TAB_IDS = TABS.map((tab) => tab.id);

export const BroadcastEventsSettings = ({ obsUrl }: { obsUrl?: string }) => {
  const t = useT('widgets/broadcastevents');
  const { currentDashboard } = useDashboard();
  const savedSettings = currentDashboard?.widgets.find(
    (w) => w.id === SETTING_ID
  ) as BroadcastEventsWidgetSettings | undefined;

  const settings: BroadcastEventsWidgetSettings = {
    enabled: savedSettings?.enabled ?? false,
    config: { ...defaultConfig, ...savedSettings?.config },
  };
  const [tab, setTab] = useStoredTab(`${SETTING_ID}Tab`, TAB_IDS);

  if (!currentDashboard) {
    return <>{t('common:action.loading')}</>;
  }

  const { config } = settings;
  // Configs saved before a kind existed lack it; show those as on.
  const kinds = { ...defaultConfig.kinds, ...config.kinds };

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
        const markKind = changeMarker(kinds, defaultConfig.kinds, (c) =>
          handleConfigChange({ kinds: { ...kinds, ...c } })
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
                {mark(
                  ['showSeconds'],
                  <SettingSliderRow
                    title={t('settings.showEachEvent')}
                    value={config.showSeconds}
                    units={t('common:unit.second')}
                    min={3}
                    max={20}
                    step={1}
                    onChange={(v) => handleConfigChange({ showSeconds: v })}
                  />
                )}
              </SettingsSection>
            )}

            {tab === 'events' && (
              <SettingsSection title={t('settings.events.title')}>
                {(
                  Object.keys(
                    KIND_LABEL_KEYS
                  ) as (keyof BroadcastEventsConfig['kinds'])[]
                ).map((kind) => (
                  <Fragment key={kind}>
                    {markKind(
                      [kind],
                      <SettingToggleRow
                        title={t(KIND_LABEL_KEYS[kind])}
                        enabled={kinds[kind]}
                        onToggle={(v) =>
                          handleConfigChange({ kinds: { ...kinds, [kind]: v } })
                        }
                      />
                    )}
                  </Fragment>
                ))}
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
