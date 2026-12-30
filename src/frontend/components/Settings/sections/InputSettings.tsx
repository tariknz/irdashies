import { useStoredTab } from '../hooks/useStoredTab';
import { useDashboard } from '@irdashies/context';
import { useMemo } from 'react';
import { useT } from '@irdashies/i18n';
import { BaseSettingsSection } from '../components/BaseSettingsSection';
import { SessionVisibility } from '../components/SessionVisibility';
import { TabButton } from '../components/TabButton';
import { SettingsTabBar } from '../components/SettingsTabBar';
import {
  InputWidgetSettings,
  LayoutNode,
  getWidgetDefaultConfig,
} from '@irdashies/types';
import { SettingDivider } from '../components/SettingDivider';
import { SettingsSection } from '../components/SettingSection';
import { SettingToggleRow } from '../components/SettingToggleRow';
import { SettingActionButton } from '../components/SettingActionButton';
import { SettingSelectRow } from '../components/SettingSelectRow';
import { SettingButtonGroupRow } from '../components/SettingButtonGroupRow';
import { LayoutVisualizer } from './LayoutVisualizer';
import { WheelImageUpload } from '../components/WheelImageUpload';
import { useWheelImage } from '../../Input/InputSteer/useWheelImage';
import {
  INPUT_ELEMENTS,
  buildDefaultInputTree,
  getInputLayoutTree,
  isEmptyLayoutTree,
} from '../../Input/layout';
import { SettingProps, settingPropFor } from '../components/SettingProp';

const WIDGET_TYPE = 'input';
const SettingProp = settingPropFor(WIDGET_TYPE);
const TABS = ['layout', 'options', 'visibility'] as const;

const defaultConfig = getWidgetDefaultConfig('input');

const DEFAULT_SHIFT_FLASH: NonNullable<
  InputWidgetSettings['config']['shiftFlash']
> = {
  enabled: false,
  source: 'redline',
  color: '#9333ea',
};

const DEFAULT_GEAR_FLASH: NonNullable<
  InputWidgetSettings['config']['gearFlash']
> = {
  enabled: false,
  upColor: '#22c55e',
  downColor: '#ef4444',
};

// Configs saved before the layout editor have no tree. Seed one from the
// enabled flags so the editor shows what the overlay draws today.
const withLayoutTree = (
  config: InputWidgetSettings['config']
): InputWidgetSettings['config'] => {
  const layoutTree = getInputLayoutTree(config);
  return layoutTree === config.layoutTree ? config : { ...config, layoutTree };
};

export const InputSettings = ({ widgetId }: { widgetId?: string }) => {
  const id = widgetId ?? WIDGET_TYPE;
  return <SingleInputWidgetSettings key={id} widgetId={id} />;
};

const SingleInputWidgetSettings = ({ widgetId }: { widgetId: string }) => {
  const t = useT('widgets/input');
  const layoutElements = useMemo(
    () =>
      INPUT_ELEMENTS.map(({ id, labelKey }) => ({ id, label: t(labelKey) })),
    [t]
  );
  const { bridge, currentDashboard, currentProfile } = useDashboard();

  const savedSettings = currentDashboard?.widgets.find(
    (w) => w.id === widgetId
  ) as InputWidgetSettings | undefined;
  const settings: InputWidgetSettings = {
    enabled: savedSettings?.enabled ?? false,
    config: withLayoutTree(
      (savedSettings?.config as InputWidgetSettings['config']) ?? defaultConfig
    ),
  };

  const currentTree = useMemo(
    () => getInputLayoutTree(settings.config),
    [settings.config]
  );

  const [activeTab, setActiveTab] = useStoredTab('inputTab', TABS);
  const wheelConfig = settings.config.steer?.config;
  const wheelFilename =
    activeTab === 'options' && wheelConfig?.style === 'custom'
      ? wheelConfig.customImageFilename
      : undefined;
  const wheelImage = useWheelImage(wheelFilename);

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
      {(handleConfigChange) => {
        const handleTreeUpdate = (newTree: LayoutNode) => {
          handleConfigChange({ layoutTree: newTree });
        };

        const config = settings.config;
        const shiftFlash = { ...DEFAULT_SHIFT_FLASH, ...config.shiftFlash };
        const gearFlash = { ...DEFAULT_GEAR_FLASH, ...config.gearFlash };

        return (
          <SettingProps
            widget={WIDGET_TYPE}
            config={settings.config}
            onChange={handleConfigChange}
          >
            <div className="space-y-4">
              <SettingsTabBar>
                <TabButton
                  id="layout"
                  activeTab={activeTab}
                  setActiveTab={setActiveTab}
                >
                  {t('common:settingsPage.tab.layout')}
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
                {activeTab === 'layout' && (
                  <SettingsSection
                    title={t('common:settingsPage.layoutEditor')}
                  >
                    {isEmptyLayoutTree(currentTree) ? (
                      <div className="h-[450px] flex items-center justify-center bg-slate-900 border border-slate-700 rounded text-sm text-slate-400">
                        {t('settings.layoutEditor.empty')}
                      </div>
                    ) : (
                      <LayoutVisualizer
                        tree={currentTree}
                        onChange={handleTreeUpdate}
                        availableWidgets={layoutElements}
                        resizable
                      />
                    )}

                    <SettingActionButton
                      label={t('common:settingsPage.resetToDefaultLayout')}
                      onClick={() =>
                        handleTreeUpdate(buildDefaultInputTree(defaultConfig))
                      }
                    />
                  </SettingsSection>
                )}

                {activeTab === 'options' && (
                  <div className="space-y-5">
                    <SettingsSection
                      title={t('common:settingsPage.widgetOptions')}
                      scaleWidgetId={widgetId}
                    >
                      <SettingProp path="useRawValues" />
                      <SettingProp path="background.opacity" />
                    </SettingsSection>

                    <SettingsSection title={t('settings.shiftFlash')}>
                      <SettingToggleRow
                        title={t('settings.flashLayoutShiftPoint.title')}
                        description={t(
                          'settings.flashLayoutShiftPoint.description'
                        )}
                        enabled={shiftFlash.enabled}
                        onToggle={(enabled) =>
                          handleConfigChange({
                            shiftFlash: { ...shiftFlash, enabled },
                          })
                        }
                      />

                      {shiftFlash.enabled && (
                        <SettingsSection>
                          <SettingButtonGroupRow<'redline' | 'shiftPoints'>
                            title={t('settings.flashAt.title')}
                            description={t('settings.flashAt.description')}
                            value={shiftFlash.source}
                            options={[
                              {
                                label: t('settings.flashAt.redline'),
                                value: 'redline',
                              },
                              {
                                label: t('settings.flashAt.shiftPoints'),
                                value: 'shiftPoints',
                              },
                            ]}
                            onChange={(source) =>
                              handleConfigChange({
                                shiftFlash: { ...shiftFlash, source },
                              })
                            }
                          />

                          <div className="flex items-center justify-between">
                            <span className="text-md text-slate-300">
                              {t('settings.flashColor')}
                            </span>
                            <input
                              aria-label={t('settings.flashColor')}
                              type="color"
                              value={shiftFlash.color}
                              onChange={(e) =>
                                handleConfigChange({
                                  shiftFlash: {
                                    ...shiftFlash,
                                    color: e.target.value,
                                  },
                                })
                              }
                              className="h-8 w-12 rounded bg-slate-700 cursor-pointer"
                            />
                          </div>
                        </SettingsSection>
                      )}
                    </SettingsSection>

                    <SettingsSection title={t('settings.gearFlash')}>
                      <SettingToggleRow
                        title={t('settings.flashGearShift.title')}
                        description={t('settings.flashGearShift.description')}
                        enabled={gearFlash.enabled}
                        onToggle={(enabled) =>
                          handleConfigChange({
                            gearFlash: { ...gearFlash, enabled },
                          })
                        }
                      />

                      {gearFlash.enabled && (
                        <SettingsSection>
                          {(
                            [
                              ['upColor', 'settings.upshiftColor'],
                              ['downColor', 'settings.downshiftColor'],
                            ] as const
                          ).map(([key, labelKey]) => (
                            <label
                              key={key}
                              className="flex items-center justify-between"
                            >
                              <span className="text-md text-slate-300">
                                {t(labelKey)}
                              </span>
                              <input
                                type="color"
                                value={gearFlash[key]}
                                onChange={(e) =>
                                  handleConfigChange({
                                    gearFlash: {
                                      ...gearFlash,
                                      [key]: e.target.value,
                                    },
                                  })
                                }
                                className="h-8 w-12 rounded bg-slate-700 cursor-pointer"
                              />
                            </label>
                          ))}
                        </SettingsSection>
                      )}
                    </SettingsSection>

                    <SettingsSection title={t('settings.trace')}>
                      <SettingProp path="trace.includeClutch" />

                      <SettingProp path="trace.includeThrottle" />

                      <SettingProp path="trace.includeBrake" />

                      <SettingProp path="trace.includeAbs" />

                      {config.trace.includeAbs && (
                        <SettingSelectRow<'overlay' | 'bar'>
                          title={t('settings.absStyle.title')}
                          description={t('settings.absStyle.description')}
                          value={config.trace.absStyle ?? 'overlay'}
                          options={[
                            {
                              label: t('settings.absStyle.overlay'),
                              value: 'overlay',
                            },
                            {
                              label: t('settings.absStyle.bar'),
                              value: 'bar',
                            },
                          ]}
                          onChange={(v) =>
                            handleConfigChange({
                              trace: {
                                ...config.trace,
                                absStyle: v,
                              },
                            })
                          }
                        />
                      )}

                      <SettingProp path="trace.includeSteer" />

                      <SettingProp path="trace.strokeWidth" />

                      <SettingProp path="trace.maxSamples" />
                    </SettingsSection>

                    <SettingsSection title={t('settings.bar')}>
                      <SettingProp path="bar.includeClutch" />

                      <SettingProp path="bar.includeThrottle" />

                      <SettingProp path="bar.includeBrake" />

                      <SettingProp path="bar.includeAbs" />
                      <SettingProp path="bar.width" />
                    </SettingsSection>

                    <SettingsSection title={t('settings.steer')}>
                      <SettingProp path="steer.config.style" />

                      {config.steer.config.style !== 'custom' && (
                        <SettingProp path="steer.config.color" />
                      )}

                      <SettingProp path="steer.config.rotationScale" />

                      {config.steer.config.style === 'custom' && (
                        <WheelImageUpload
                          key={currentProfile?.id}
                          filename={wheelFilename}
                          image={wheelImage}
                          saveImage={bridge.saveWheelImage}
                          onChange={(customImageFilename) =>
                            handleConfigChange({
                              steer: {
                                ...config.steer,
                                config: {
                                  ...config.steer.config,
                                  customImageFilename,
                                },
                              },
                            })
                          }
                        />
                      )}
                    </SettingsSection>

                    <SettingsSection title={t('common:settingsPage.gear')}>
                      <SettingProp path="gear.size" />

                      <SettingProp path="gear.showspeed" />

                      {config.gear.showspeed && (
                        <SettingsSection>
                          <SettingProp path="gear.unit" />

                          <SettingProp path="gear.showspeedunit" />

                          <SettingProp path="gear.swapSpeedUnit" />
                        </SettingsSection>
                      )}
                    </SettingsSection>
                  </div>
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
        );
      }}
    </BaseSettingsSection>
  );
};
