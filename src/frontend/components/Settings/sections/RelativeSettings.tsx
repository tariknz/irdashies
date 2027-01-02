import { ManufacturerLogoStyleRow } from '../components/ManufacturerLogoStyleRow';
import { useStoredTab } from '../hooks/useStoredTab';
import { useState } from 'react';
import { BaseSettingsSection } from '../components/BaseSettingsSection';
import { useDashboard } from '@irdashies/context';
import { useT } from '@irdashies/i18n';
import {
  RelativeWidgetSettings,
  getWidgetDefaultConfig,
} from '@irdashies/types';
import { TabButton } from '../components/TabButton';
import { SettingsTabBar } from '../components/SettingsTabBar';
import { SortableList } from '../../SortableList';
import { DraggableSettingItem } from '../components/DraggableSettingItem';
import { activeReactiveColumns } from '../../Standings/reactiveColumns';
import { reactiveColumnToggle } from '../components/reactiveColumnToggle';
import { BadgeFormatPreview } from '../components/BadgeFormatPreview';
import { RELATIVE_BADGE_FORMATS } from '../components/badgeFormats';
import { LmuBadgeFormatPreview } from '../components/LmuBadgeFormatPreview';
import { FormatSelect } from '../components/FormatSelect';
import { LMU_BADGE_FORMATS } from '@irdashies/types';
import { DEFAULT_SESSION_BAR_DISPLAY_ORDER } from '@irdashies/types';
import { SessionVisibility } from '../components/SessionVisibility';
import {
  DriverNameOptions,
  LapTimeFormat,
} from '../components/DisplayOrderOptions';
import { SettingDivider } from '../components/SettingDivider';
import { SettingsSection } from '../components/SettingSection';
import { SettingActionButton } from '../components/SettingActionButton';
import { SettingProps, settingPropFor } from '../components/SettingProp';
import {
  SessionBarItemsList,
  SessionBarItemConfig,
} from '../components/SessionBarItemsList';

const SETTING_ID = 'relative';
const SettingProp = settingPropFor(SETTING_ID);

interface SortableSetting {
  id: string;
  labelKey: string;
  configKey: keyof RelativeWidgetSettings['config'];
  hasSubSetting?: boolean;
}

const sortableSettings: SortableSetting[] = [
  {
    id: 'position',
    labelKey: 'common:settingsPage.position',
    configKey: 'position',
  },
  {
    id: 'carNumber',
    labelKey: 'common:settingsPage.carNumber',
    configKey: 'carNumber',
  },
  {
    id: 'countryFlags',
    labelKey: 'common:settingsPage.countryFlags',
    configKey: 'countryFlags',
  },
  {
    id: 'driverName',
    labelKey: 'common:settingsPage.driverName',
    configKey: 'driverName',
    hasSubSetting: true,
  },
  {
    id: 'teamName',
    labelKey: 'common:settingsPage.teamName',
    configKey: 'teamName',
  },
  {
    id: 'pitStatus',
    labelKey: 'common:settingsPage.pitStatus',
    configKey: 'pitStatus',
    hasSubSetting: true,
  },
  {
    id: 'carManufacturer',
    labelKey: 'common:settingsPage.carManufacturer',
    configKey: 'carManufacturer',
    hasSubSetting: true,
  },
  {
    id: 'driverTag',
    labelKey: 'common:settingsPage.driverTag',
    configKey: 'driverTag',
  },
  {
    id: 'lmuBadge',
    labelKey: 'common:settingsPage.lmuBadge',
    configKey: 'lmuBadge',
  },
  { id: 'badge', labelKey: 'common:settingsPage.rating', configKey: 'badge' },
  {
    id: 'iratingChange',
    labelKey: 'common:settingsPage.iRatingOrDrChange',
    configKey: 'iratingChange',
  },
  {
    id: 'positionChange',
    labelKey: 'common:settingsPage.positionChange',
    configKey: 'positionChange',
  },
  { id: 'delta', labelKey: 'common:settingsPage.relative', configKey: 'delta' },
  {
    id: 'fastestTime',
    labelKey: 'common:settingsPage.bestTime',
    configKey: 'fastestTime',
  },
  {
    id: 'lastTime',
    labelKey: 'common:settingsPage.lastTime',
    configKey: 'lastTime',
  },
  {
    id: 'avgLapTime',
    labelKey: 'common:settingsPage.averageLapTime',
    configKey: 'avgLapTime',
    hasSubSetting: true,
  },
  {
    id: 'compound',
    labelKey: 'common:settingsPage.tireCompound',
    configKey: 'compound',
    hasSubSetting: true,
  },
  {
    id: 'lapTimeDeltas',
    labelKey: 'settings.lapDelta',
    configKey: 'lapTimeDeltas',
    hasSubSetting: true,
  },
  {
    id: 'pushToPass',
    labelKey: 'common:settingsPage.pushToPass',
    configKey: 'pushToPass',
  },
  {
    id: 'trackLimits',
    labelKey: 'common:settingsPage.trackLimits',
    configKey: 'trackLimits',
  },
  {
    id: 'lmuVirtualEnergy',
    labelKey: 'common:settingsPage.virtualEnergy',
    configKey: 'lmuVirtualEnergy',
  },
];

const defaultConfig = getWidgetDefaultConfig('relative');

interface DisplaySettingsListProps {
  itemsOrder: string[];
  onReorder: (newOrder: string[]) => void;
  settings: RelativeWidgetSettings;
  handleConfigChange: (
    changes: Partial<RelativeWidgetSettings['config']>
  ) => void;
}

const DisplaySettingsList = ({
  itemsOrder,
  onReorder,
  settings,
  handleConfigChange,
}: DisplaySettingsListProps) => {
  const t = useT('widgets/relative');
  const items = itemsOrder
    .map((id) => {
      const setting = sortableSettings.find((s) => s.id === id);
      return setting ? { ...setting } : null;
    })
    .filter((s): s is SortableSetting => s !== null);

  return (
    <SortableList
      items={items}
      onReorder={(newItems) => onReorder(newItems.map((i) => i.id))}
      renderItem={(setting, sortableProps) => {
        const { configKey } = setting;
        const configValue = settings.config[configKey];
        const isEnabled = (configValue as { enabled: boolean }).enabled;

        return (
          <DraggableSettingItem
            key={setting.id}
            label={t(setting.labelKey)}
            enabled={isEnabled}
            onToggle={(enabled) => {
              const cv = settings.config[configKey] as {
                enabled: boolean;
                [key: string]: unknown;
              };
              handleConfigChange({
                [configKey]: { ...cv, enabled },
              });
            }}
            sortableProps={sortableProps}
            hideWhenEmpty={reactiveColumnToggle(
              setting.id,
              settings.config.reactiveColumns,
              (reactiveColumns) => handleConfigChange({ reactiveColumns })
            )}
          >
            {configKey === 'badge' && isEnabled && (
              <FormatSelect
                label="iRacing"
                value={settings.config.badge.badgeFormat}
                options={RELATIVE_BADGE_FORMATS}
                renderOption={(format) => (
                  <BadgeFormatPreview format={format} />
                )}
                onChange={(badgeFormat) =>
                  handleConfigChange({
                    badge: { ...settings.config.badge, badgeFormat },
                  })
                }
              />
            )}
            {configKey === 'badge' && isEnabled && (
              <FormatSelect
                label={t('settings.badge.lmuFormat.label')}
                value={settings.config.badge.lmuFormat ?? 'plates'}
                options={LMU_BADGE_FORMATS}
                renderOption={(format) => (
                  <LmuBadgeFormatPreview format={format} />
                )}
                onChange={(lmuFormat) =>
                  handleConfigChange({
                    badge: { ...settings.config.badge, lmuFormat },
                  })
                }
              />
            )}
            {configKey === 'driverName' &&
              settings.config.driverName.enabled && (
                <>
                  <DriverNameOptions
                    value={settings.config.driverName.nameFormat}
                    onChange={(nameFormat) =>
                      handleConfigChange({
                        driverName: {
                          ...settings.config.driverName,
                          nameFormat,
                        },
                      })
                    }
                  />
                  <SettingProp
                    path="driverName.removeNumbersFromName"
                    variant="compact"
                  />
                  <SettingProp
                    path="driverName.showStatusBadges"
                    variant="compact"
                  />
                  {settings.config.driverName.showStatusBadges !== false &&
                    activeReactiveColumns(settings.config).length > 0 && (
                      <SettingProp
                        path="driverName.reactiveStatusBadges"
                        variant="compact"
                      />
                    )}
                </>
              )}
            {(configKey === 'fastestTime' || configKey === 'lastTime') &&
              settings.config[configKey].enabled && (
                <LapTimeFormat
                  value={settings.config[configKey].timeFormat}
                  onChange={(timeFormat) =>
                    handleConfigChange({
                      [configKey]: {
                        ...settings.config[configKey],
                        timeFormat,
                      },
                    })
                  }
                />
              )}
            {configKey === 'compound' && settings.config.compound.enabled && (
              <>
                <SettingProp path="compound.history" variant="compact" />
                {(settings.config.compound.history ?? 'current') !==
                  'current' && (
                  <SettingProp path="compound.displayMode" variant="compact" />
                )}
                <SettingProp path="compound.iconStyle" variant="compact" />
                <SettingProp path="compound.showPitCount" variant="compact" />
              </>
            )}
            {setting.hasSubSetting &&
              configKey === 'pitStatus' &&
              settings.config.pitStatus.enabled && (
                <>
                  <SettingProp path="pitStatus.showPitTime" variant="compact" />
                  <SettingProp
                    path="pitStatus.pitLapDisplayMode"
                    variant="compact"
                  />
                </>
              )}
            {setting.hasSubSetting &&
              configKey === 'carManufacturer' &&
              settings.config.carManufacturer.enabled && (
                <>
                  <ManufacturerLogoStyleRow
                    value={settings.config.manufacturerLogoStyle}
                    onChange={(manufacturerLogoStyle) =>
                      handleConfigChange({ manufacturerLogoStyle })
                    }
                  />
                  <SettingProp
                    path="carManufacturer.hideIfSingleMake"
                    variant="compact"
                  />
                </>
              )}
            {configKey === 'avgLapTime' &&
              settings.config.avgLapTime?.enabled && (
                <>
                  <SettingProp path="avgLapTime.numLaps" variant="compact" />
                  <SettingProp path="avgLapTime.timeFormat" variant="compact" />
                  <SettingProp
                    path="avgLapTime.excludePitLaps"
                    variant="compact"
                  />
                </>
              )}
            {setting.hasSubSetting &&
              configKey === 'lapTimeDeltas' &&
              settings.config.lapTimeDeltas.enabled && (
                <>
                  <SettingProp path="lapTimeDeltas.numLaps" variant="compact" />
                  <SettingProp
                    path="lapTimeDeltas.decimalPlaces"
                    variant="compact"
                  />
                </>
              )}
          </DraggableSettingItem>
        );
      }}
    />
  );
};

export const RelativeSettings = ({
  widgetId = SETTING_ID,
}: {
  widgetId?: string;
}) => {
  const t = useT('widgets/relative');
  const tSettings = useT('settings');
  const { currentDashboard } = useDashboard();
  const savedSettings = currentDashboard?.widgets.find(
    (w) => w.id === widgetId
  ) as RelativeWidgetSettings | undefined;
  const settings: RelativeWidgetSettings = {
    enabled: savedSettings?.enabled ?? true,
    config:
      (savedSettings?.config as RelativeWidgetSettings['config']) ??
      defaultConfig,
  };
  const [itemsOrder, setItemsOrder] = useState(() => {
    const validIds = new Set(sortableSettings.map((s) => s.id));
    const saved = settings.config.displayOrder ?? [];
    const filtered = saved.filter((id) => validIds.has(id));
    const present = new Set(filtered);
    const missing = sortableSettings
      .filter((s) => !present.has(s.id))
      .map((s) => s.id);
    return [...filtered, ...missing];
  });

  const [activeTab, setActiveTab] = useStoredTab('relativeTab', [
    'display',
    'options',
    'header',
    'footer',
    'styling',
    'visibility',
  ]);

  if (!currentDashboard) {
    return <>{t('common:action.loading')}</>;
  }

  return (
    <BaseSettingsSection
      title={tSettings('widget.relative.name')}
      description={t('settings.page.description')}
      settings={settings}
      widgetId={widgetId}
    >
      {(handleConfigChange) => {
        const manufacturerLogoStyleRow = (
          <ManufacturerLogoStyleRow
            value={settings.config.manufacturerLogoStyle}
            onChange={(manufacturerLogoStyle) =>
              handleConfigChange({ manufacturerLogoStyle })
            }
          />
        );
        const handleDisplayOrderChange = (newOrder: string[]) => {
          setItemsOrder(newOrder);
          handleConfigChange({ displayOrder: newOrder });
        };

        return (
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
                  id="header"
                  activeTab={activeTab}
                  setActiveTab={setActiveTab}
                >
                  {t('common:settingsPage.tab.header')}
                </TabButton>
                <TabButton
                  id="footer"
                  activeTab={activeTab}
                  setActiveTab={setActiveTab}
                >
                  {t('common:settingsPage.tab.footer')}
                </TabButton>
                <TabButton
                  id="styling"
                  activeTab={activeTab}
                  setActiveTab={setActiveTab}
                >
                  {t('common:settingsPage.tab.styling')}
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
                      <h4 className="text-md font-medium text-slate-200">
                        {t('common:settingsPage.displayOrder')}
                      </h4>
                      <DisplaySettingsList
                        itemsOrder={itemsOrder}
                        onReorder={handleDisplayOrderChange}
                        settings={settings}
                        handleConfigChange={handleConfigChange}
                      />

                      <SettingActionButton
                        label={t('common:settingsPage.resetToDefaultOrder')}
                        onClick={() => {
                          const defaultOrder = sortableSettings.map(
                            (s) => s.id
                          );
                          setItemsOrder(defaultOrder);
                          handleConfigChange({ displayOrder: defaultOrder });
                        }}
                      />
                    </SettingsSection>
                  </>
                )}

                {activeTab === 'options' && (
                  <>
                    <SettingsSection
                      title={t('common:settingsPage.driverStandings')}
                    >
                      <SettingProp path="buffer" />
                      <SettingProp path="useLivePosition" />
                      <SettingProp path="radio.persistenceSeconds" />
                    </SettingsSection>

                    <SettingDivider />

                    <SettingsSection title={t('common:settingsPage.titleBar')}>
                      <SettingProp path="titleBar.enabled" />

                      {settings.config.titleBar.enabled && (
                        <SettingsSection variant="inline">
                          <SettingProp path="titleBar.progressBar.enabled" />
                        </SettingsSection>
                      )}
                    </SettingsSection>

                    <SettingDivider />

                    <SettingsSection
                      title={t('common:settingsPage.background')}
                    >
                      <SettingProp path="background.opacity" />
                      <SettingProp path="foreground.opacity" />
                      <SettingProp path="rowSeparators" />
                    </SettingsSection>

                    <SettingDivider />

                    <SettingsSection title={t('settings.relativeTime')}>
                      <SettingProp path="delta.precision" />
                    </SettingsSection>
                  </>
                )}

                {activeTab === 'header' && (
                  <SettingsSection title={t('common:settingsPage.headerBar')}>
                    <SettingProp path="headerBar.enabled" />

                    {settings.config.headerBar.enabled && (
                      <>
                        <SessionBarItemsList
                          manufacturerLogoStyleRow={manufacturerLogoStyleRow}
                          items={settings.config.headerBar.displayOrder}
                          onReorder={(newOrder) => {
                            handleConfigChange({
                              headerBar: {
                                ...settings.config.headerBar,
                                displayOrder: newOrder,
                              },
                            });
                          }}
                          getItemConfig={(id) => {
                            const item =
                              settings.config.headerBar[
                                id as keyof typeof settings.config.headerBar
                              ];
                            if (
                              typeof item === 'object' &&
                              item !== null &&
                              'enabled' in item
                            ) {
                              return item as SessionBarItemConfig;
                            }
                            return undefined;
                          }}
                          updateItemConfig={(id, config) => {
                            const item =
                              settings.config.headerBar[
                                id as keyof typeof settings.config.headerBar
                              ];
                            if (
                              typeof item === 'object' &&
                              item !== null &&
                              'enabled' in item
                            ) {
                              handleConfigChange({
                                headerBar: {
                                  ...settings.config.headerBar,
                                  [id]: {
                                    ...(item as SessionBarItemConfig),
                                    ...config,
                                  },
                                },
                              });
                            }
                          }}
                        />

                        <SettingActionButton
                          label={t('common:settingsPage.resetToDefaultOrder')}
                          onClick={() => {
                            handleConfigChange({
                              headerBar: {
                                ...settings.config.headerBar,
                                displayOrder: [
                                  ...DEFAULT_SESSION_BAR_DISPLAY_ORDER,
                                ],
                              },
                            });
                          }}
                        />
                      </>
                    )}
                  </SettingsSection>
                )}

                {activeTab === 'footer' && (
                  <SettingsSection title={t('common:settingsPage.footerBar')}>
                    <SettingProp path="footerBar.enabled" />

                    {settings.config.footerBar.enabled && (
                      <>
                        <SessionBarItemsList
                          manufacturerLogoStyleRow={manufacturerLogoStyleRow}
                          items={settings.config.footerBar.displayOrder}
                          onReorder={(newOrder) => {
                            handleConfigChange({
                              footerBar: {
                                ...settings.config.footerBar,
                                displayOrder: newOrder,
                              },
                            });
                          }}
                          getItemConfig={(id) => {
                            const item =
                              settings.config.footerBar[
                                id as keyof typeof settings.config.footerBar
                              ];
                            if (
                              typeof item === 'object' &&
                              item !== null &&
                              'enabled' in item
                            ) {
                              return item as SessionBarItemConfig;
                            }
                            return undefined;
                          }}
                          updateItemConfig={(id, config) => {
                            const item =
                              settings.config.footerBar[
                                id as keyof typeof settings.config.footerBar
                              ];
                            if (
                              typeof item === 'object' &&
                              item !== null &&
                              'enabled' in item
                            ) {
                              handleConfigChange({
                                footerBar: {
                                  ...settings.config.footerBar,
                                  [id]: {
                                    ...(item as SessionBarItemConfig),
                                    ...config,
                                  },
                                },
                              });
                            }
                          }}
                        />

                        <SettingActionButton
                          label={t('common:settingsPage.resetToDefaultOrder')}
                          onClick={() => {
                            handleConfigChange({
                              footerBar: {
                                ...settings.config.footerBar,
                                displayOrder: [
                                  ...DEFAULT_SESSION_BAR_DISPLAY_ORDER,
                                ],
                              },
                            });
                          }}
                        />
                      </>
                    )}
                  </SettingsSection>
                )}

                {activeTab === 'styling' && (
                  <div className="space-y-5">
                    <SettingsSection
                      title={t('common:settingsPage.driverPosition')}
                    >
                      <SettingProp path="stylingOptions.driverPosition.background" />
                    </SettingsSection>

                    <SettingsSection title={t('common:settingsPage.carNumber')}>
                      <SettingProp path="stylingOptions.driverNumber.background" />
                      <SettingProp path="stylingOptions.driverNumber.border" />
                    </SettingsSection>

                    <SettingsSection title={t('common:settingsPage.badges')}>
                      <SettingProp path="stylingOptions.badge" />
                      <SettingProp path="stylingOptions.statusBadges" />
                    </SettingsSection>

                    <SettingsSection title={t('settings.flagContour')}>
                      <SettingProp path="stylingOptions.flagContour.enabled" />
                      {settings.config.stylingOptions?.flagContour?.enabled && (
                        <SettingProp path="stylingOptions.flagContour.borderWidth" />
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

                    <SettingProp path="hideDriversInPitStall" />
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
