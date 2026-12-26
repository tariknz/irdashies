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
import { useDashboard } from '@irdashies/context';
import { getWidgetDefaultConfig } from '@irdashies/types';
import type {
  BroadcastEventsConfig,
  BroadcastEventsWidgetSettings,
} from '@irdashies/types';

const SETTING_ID = 'broadcastevents';

const defaultConfig = getWidgetDefaultConfig('broadcastevents');

const KIND_LABELS: Record<keyof BroadcastEventsConfig['kinds'], string> = {
  crash: 'Incidents (crash, impact)',
  slowdown: 'Slow / stopped car',
  offTrack: 'Off track',
  blackFlag: 'Black flag',
  yellow: 'Yellow flag',
  caution: 'Full course yellow',
  fastestLap: 'Fastest lap in class',
  pitStop: 'Pit stop (pit lane time)',
  meatball: 'Meatball (repair) flag',
  disqualified: 'Disqualified',
  finalLap: 'Final lap (white flag)',
  checkered: 'Checkered flag with winner',
};

type ModuleTab = 'options' | 'events' | 'visibility';

const TABS: { id: ModuleTab; label: string }[] = [
  { id: 'options', label: 'Options' },
  { id: 'events', label: 'Events' },
  { id: 'visibility', label: 'Visibility' },
];

const TAB_IDS = TABS.map((tab) => tab.id);

export const BroadcastEventsSettings = ({ obsUrl }: { obsUrl?: string }) => {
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
    return <>Loading...</>;
  }

  const { config } = settings;
  // Configs saved before a kind existed lack it; show those as on.
  const kinds = { ...defaultConfig.kinds, ...config.kinds };

  return (
    <BaseSettingsSection
      disableInternalScroll
      title="Broadcast Events"
      description={
        <BroadcastModuleDescription obsUrl={obsUrl}>
          Race control popups for the stream: incidents, yellow and black flags,
          with a card for the driver involved. Uses the Gantry incident detector
          and its thresholds.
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
              {TABS.map(({ id, label }) => (
                <TabButton
                  key={id}
                  id={id}
                  activeTab={tab}
                  setActiveTab={setTab}
                >
                  {label}
                </TabButton>
              ))}
            </SettingsTabBar>

            {tab === 'options' && (
              <SettingsSection
                title="Widget options"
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
                    title="Background Opacity"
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
                    title="Show Each Event For"
                    value={config.showSeconds}
                    units="s"
                    min={3}
                    max={20}
                    step={1}
                    onChange={(v) => handleConfigChange({ showSeconds: v })}
                  />
                )}
              </SettingsSection>
            )}

            {tab === 'events' && (
              <SettingsSection title="Events">
                {(
                  Object.keys(
                    KIND_LABELS
                  ) as (keyof BroadcastEventsConfig['kinds'])[]
                ).map((kind) => (
                  <Fragment key={kind}>
                    {markKind(
                      [kind],
                      <SettingToggleRow
                        title={KIND_LABELS[kind]}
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
              <SettingsSection title="Visibility">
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
