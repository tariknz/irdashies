import { ManufacturerLogoStyleRow } from '../components/ManufacturerLogoStyleRow';
import { useStoredTab } from '../hooks/useStoredTab';
import { BaseSettingsSection } from '../components/BaseSettingsSection';
import {
  StandingsWidgetSettings,
  SettingsTabType,
  getWidgetDefaultConfig,
} from '@irdashies/types';
import { useDashboard } from '@irdashies/context';
import { useT } from '@irdashies/i18n';
import { copyOverlayToGantryStandings } from './gantryStandingsEdits';
import { TabButton } from '../components/TabButton';
import { SettingsTabBar } from '../components/SettingsTabBar';
import { SortableList } from '../../SortableList';
import { DraggableSettingItem } from '../components/DraggableSettingItem';
import { activeReactiveColumns } from '../../Standings/reactiveColumns';
import { reactiveColumnToggle } from '../components/reactiveColumnToggle';
import { BadgeFormatPreview } from '../components/BadgeFormatPreview';
import { IRACING_BADGE_FORMATS } from '../components/badgeFormats';
import { LmuBadgeFormatPreview } from '../components/LmuBadgeFormatPreview';
import { FormatSelect } from '../components/FormatSelect';
import { LMU_BADGE_FORMATS } from '@irdashies/types';
import {
  DriverNameOptions,
  LapTimeFormat,
} from '../components/DisplayOrderOptions';
import { DEFAULT_SESSION_BAR_DISPLAY_ORDER } from '@irdashies/types';
import { SessionVisibility } from '../components/SessionVisibility';
import { SettingDivider } from '../components/SettingDivider';
import { SettingsSection } from '../components/SettingSection';
import {
  SettingCheckboxRow,
  SettingToggleRow,
} from '../components/SettingToggleRow';
import { SettingActionButton } from '../components/SettingActionButton';
import { SettingProps, settingPropFor } from '../components/SettingProp';
import { SettingSelectRow } from '../components/SettingSelectRow';
import {
  SessionBarItemsList,
  SessionBarItemConfig,
} from '../components/SessionBarItemsList';

const SETTING_ID = 'standings';
const SettingProp = settingPropFor(SETTING_ID);

interface SortableSetting {
  id: string;
  labelKey: string;
  configKey: keyof StandingsWidgetSettings['config'];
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
    hasSubSetting: true,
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
    hasSubSetting: true,
  },
  {
    id: 'positionChange',
    labelKey: 'common:settingsPage.positionChange',
    configKey: 'positionChange',
  },
  {
    id: 'gap',
    labelKey: 'settings.column.gap',
    configKey: 'gap',
    hasSubSetting: true,
  },
  {
    id: 'interval',
    labelKey: 'settings.column.interval',
    configKey: 'interval',
    hasSubSetting: true,
  },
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
    id: 'compound',
    labelKey: 'common:settingsPage.tireCompound',
    configKey: 'compound',
    hasSubSetting: true,
  },
  {
    id: 'lapTimeDeltas',
    labelKey: 'settings.column.lapTimeDeltas',
    configKey: 'lapTimeDeltas',
    hasSubSetting: true,
  },
  {
    id: 'avgLapTime',
    labelKey: 'common:settingsPage.averageLapTime',
    configKey: 'avgLapTime',
    hasSubSetting: true,
  },
  {
    id: 'lapCount',
    labelKey: 'settings.column.lapCount',
    configKey: 'lapCount',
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

const defaultConfig = getWidgetDefaultConfig('standings');

interface DisplaySettingsListProps {
  itemsOrder: string[];
  onReorder: (newOrder: string[]) => void;
  settings: StandingsWidgetSettings;
  handleConfigChange: (
    changes: Partial<StandingsWidgetSettings['config']>
  ) => void;
}

const DisplaySettingsList = ({
  itemsOrder,
  onReorder,
  settings,
  handleConfigChange,
}: DisplaySettingsListProps) => {
  const t = useT('widgets/standings');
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
        const isEnabled =
          (configValue as { enabled: boolean } | undefined)?.enabled ?? false;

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
            {setting.hasSubSetting &&
              configKey === 'iratingChange' &&
              settings.config.iratingChange.enabled && (
                <SettingProp
                  path="iratingChange.estimateInPractice"
                  variant="compact"
                />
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
            {setting.hasSubSetting &&
              configKey === 'avgLapTime' &&
              settings.config.avgLapTime.enabled && (
                <>
                  <SettingProp path="avgLapTime.numLaps" variant="compact" />
                  <SettingProp path="avgLapTime.timeFormat" variant="compact" />
                  <SettingProp
                    path="avgLapTime.excludePitLaps"
                    variant="compact"
                  />
                </>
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
            {configKey === 'gap' && settings.config.gap.enabled && (
              <>
                <SettingProp path="gap.reference" variant="compact" />
                {settings.config.gap.reference === 'player' && (
                  <p className="text-sm text-slate-400">
                    {t('settings.gapReference.playerDescription')}
                  </p>
                )}
              </>
            )}
            {configKey === 'interval' && settings.config.interval.enabled && (
              <SettingProp path="interval.displayMode" variant="compact" />
            )}
            {setting.hasSubSetting &&
              (configKey === 'gap' || configKey === 'interval') &&
              (configValue as { enabled: boolean }).enabled && (
                <SettingProp
                  path={`${configKey}.decimalPlaces`}
                  variant="compact"
                />
              )}
            {configKey === 'badge' && isEnabled && (
              <FormatSelect
                label="iRacing"
                value={settings.config.badge.badgeFormat}
                options={IRACING_BADGE_FORMATS}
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
                  <SettingProp path="driverName.subtext" variant="compact" />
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
            {configKey === 'teamName' && settings.config.teamName.enabled && (
              <SettingProp path="teamName.subtext" variant="compact" />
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
          </DraggableSettingItem>
        );
      }}
    />
  );
};

const buildItemsOrder = (saved: string[] | undefined) => {
  const validIds = new Set(sortableSettings.map((s) => s.id));
  const filtered = (saved ?? []).filter((id) => validIds.has(id));
  const present = new Set(filtered);
  const missing = sortableSettings
    .filter((s) => !present.has(s.id))
    .map((s) => s.id);
  return [...filtered, ...missing];
};

const StandingsSettingsPage = ({ widgetId }: { widgetId: string }) => {
  const t = useT('widgets/standings');
  const tSettings = useT('settings');
  const { currentDashboard, onDashboardUpdated } = useDashboard();
  const savedWidget = currentDashboard?.widgets.find((w) => w.id === widgetId);
  const savedSettings = savedWidget as StandingsWidgetSettings | undefined;
  const isGantryOnly = savedWidget?.placement === 'gantry';
  const settings: StandingsWidgetSettings = {
    enabled: savedSettings?.enabled ?? false,
    config:
      (savedSettings?.config as StandingsWidgetSettings['config']) ??
      defaultConfig,
  };
  const itemsOrder = buildItemsOrder(settings.config.displayOrder);

  const [activeTab, setActiveTab] = useStoredTab('standingsTab', [
    'display',
    'options',
    'header',
    'footer',
    'styling',
    'visibility',
  ]);

  const shownTab: SettingsTabType =
    isGantryOnly && activeTab === 'visibility' ? 'display' : activeTab;

  if (!currentDashboard) {
    return <>{t('common:action.loading')}</>;
  }

  return (
    <BaseSettingsSection
      title={tSettings('widget.standings.name')}
      description={t('settings.page.description')}
      settings={settings}
      widgetId={widgetId}
      hidePositionReset={isGantryOnly}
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
          handleConfigChange({ displayOrder: newOrder });
        };

        return (
          <SettingProps
            widget={SETTING_ID}
            config={settings.config}
            onChange={handleConfigChange}
          >
            <div className="space-y-4">
              {isGantryOnly && (
                <div className="flex flex-wrap items-center gap-3">
                  <span
                    className="px-1.5 py-0.5 text-xs font-bold uppercase tracking-wider rounded bg-amber-500/20 text-amber-300 border border-amber-500/40"
                    title={t('settings.gantryOnlyHint')}
                  >
                    {tSettings('instances.gantryOnly.badge')}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      currentDashboard &&
                      onDashboardUpdated?.(
                        copyOverlayToGantryStandings(currentDashboard, widgetId)
                      )
                    }
                    title={t('settings.copyOverlaySettings')}
                    className="px-3 py-1 text-xs rounded border transition-colors bg-slate-700 hover:bg-settings-hover text-slate-200 border-settings-boundary"
                  >
                    {t('common:settingsPage.copySettingsFromOverlay')}
                  </button>
                </div>
              )}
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
                {!isGantryOnly && (
                  <TabButton
                    id="visibility"
                    activeTab={activeTab}
                    setActiveTab={setActiveTab}
                  >
                    {t('common:settingsPage.tab.visibility')}
                  </TabButton>
                )}
              </SettingsTabBar>

              <div>
                {shownTab === 'display' && (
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
                          handleConfigChange({ displayOrder: defaultOrder });
                        }}
                      />
                    </SettingsSection>
                  </>
                )}

                {shownTab === 'options' && (
                  <>
                    <SettingsSection title={t('settings.multiclass.title')}>
                      <SettingProp path="customClassOrdering" />
                    </SettingsSection>

                    <SettingDivider />

                    <SettingsSection
                      title={t('common:settingsPage.driverStandings')}
                    >
                      <SettingProp path="driverStandings.buffer" />
                      <SettingProp path="driverStandings.numNonClassDrivers" />
                      <SettingProp path="driverStandings.minPlayerClassDrivers" />
                      <SettingProp path="driverStandings.numTopDrivers" />

                      {settings.config.driverStandings.numTopDrivers > 0 && (
                        <SettingProp path="driverStandings.topDriverDivider" />
                      )}

                      {isGantryOnly && (
                        <SettingProp path="driverStandings.showAll" />
                      )}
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
                      <SettingProp path="driverRow.opacity" />
                      <SettingProp path="rowSeparators" />
                    </SettingsSection>
                  </>
                )}

                {shownTab === 'header' && (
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

                {shownTab === 'footer' && (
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

                {shownTab === 'styling' && (
                  <div className="space-y-5">
                    <SettingsSection title={t('settings.classHeader.title')}>
                      <SettingToggleRow
                        title={t('settings.classNameBackground.title')}
                        description={t(
                          'settings.classNameBackground.description'
                        )}
                        enabled={
                          settings.config.classHeaderStyle?.className
                            ?.colorBackground ?? true
                        }
                        onToggle={(newValue) =>
                          handleConfigChange({
                            classHeaderStyle: {
                              ...settings.config.classHeaderStyle,
                              className: { colorBackground: newValue },
                            },
                          })
                        }
                      />
                      <SettingToggleRow
                        title={t('settings.classInfoBackground.title')}
                        description={t(
                          'settings.classInfoBackground.description'
                        )}
                        enabled={
                          settings.config.classHeaderStyle?.classInfo
                            ?.colorBackground ?? true
                        }
                        onToggle={(newValue) =>
                          handleConfigChange({
                            classHeaderStyle: {
                              ...settings.config.classHeaderStyle,
                              classInfo: { colorBackground: newValue },
                            },
                          })
                        }
                      />
                      <SettingToggleRow
                        title={t('settings.bottomBorder.title')}
                        description={t('settings.bottomBorder.description')}
                        enabled={
                          settings.config.classHeaderStyle?.classDivider
                            ?.bottomBorder ?? false
                        }
                        onToggle={(newValue) =>
                          handleConfigChange({
                            classHeaderStyle: {
                              ...settings.config.classHeaderStyle,
                              classDivider: { bottomBorder: newValue },
                            },
                          })
                        }
                      />
                      <SettingToggleRow
                        title={t('settings.compactSoFFormatting.title')}
                        description={t(
                          'settings.compactSoFFormatting.description'
                        )}
                        enabled={
                          settings.config.classHeaderStyle?.compactSof ?? false
                        }
                        onToggle={(newValue) =>
                          handleConfigChange({
                            classHeaderStyle: {
                              ...settings.config.classHeaderStyle,
                              compactSof: newValue,
                            },
                          })
                        }
                      />
                      <div className="space-y-3">
                        <SettingToggleRow
                          title={t('settings.showManufacturerCounts.title')}
                          description={t(
                            'settings.showManufacturerCounts.description'
                          )}
                          enabled={
                            settings.config.classHeaderStyle?.manufacturerStats
                              ?.enabled ?? false
                          }
                          onToggle={(newValue) =>
                            handleConfigChange({
                              classHeaderStyle: {
                                ...settings.config.classHeaderStyle,
                                manufacturerStats: {
                                  enabled: newValue,
                                  cap:
                                    settings.config.classHeaderStyle
                                      ?.manufacturerStats?.cap ?? 5,
                                  showPlayerManufacturer:
                                    settings.config.classHeaderStyle
                                      ?.manufacturerStats
                                      ?.showPlayerManufacturer ?? false,
                                },
                              },
                            })
                          }
                        />
                        {(settings.config.classHeaderStyle?.manufacturerStats
                          ?.enabled ??
                          false) && (
                          // Indented under a bar, like Show Estimated Laps' own
                          // sub-option.
                          <div
                            data-testid="manufacturer-counts-options"
                            className="ml-2 pl-4 border-l-2 border-settings-boundary space-y-3"
                          >
                            {manufacturerLogoStyleRow}
                            <SettingSelectRow
                              title={t('settings.maxManufacturersShow')}
                              value={
                                settings.config.classHeaderStyle?.manufacturerStats?.cap?.toString() ??
                                'all'
                              }
                              options={[
                                ...Array.from({ length: 10 }, (_, i) => ({
                                  label: (i + 1).toString(),
                                  value: (i + 1).toString(),
                                })),
                                {
                                  label: t('common:settingsPage.all'),
                                  value: 'all',
                                },
                              ]}
                              onChange={(v) =>
                                handleConfigChange({
                                  classHeaderStyle: {
                                    ...settings.config.classHeaderStyle,
                                    manufacturerStats: {
                                      enabled: true,
                                      cap: v === 'all' ? null : parseInt(v),
                                      showPlayerManufacturer:
                                        settings.config.classHeaderStyle
                                          ?.manufacturerStats
                                          ?.showPlayerManufacturer ?? false,
                                    },
                                  },
                                })
                              }
                            />
                            <SettingCheckboxRow
                              title={t('settings.alwaysShowManufacturer.title')}
                              description={t(
                                'settings.alwaysShowManufacturer.description'
                              )}
                              enabled={
                                settings.config.classHeaderStyle
                                  ?.manufacturerStats?.showPlayerManufacturer ??
                                false
                              }
                              onToggle={(newValue) =>
                                handleConfigChange({
                                  classHeaderStyle: {
                                    ...settings.config.classHeaderStyle,
                                    manufacturerStats: {
                                      enabled: true,
                                      cap:
                                        settings.config.classHeaderStyle
                                          ?.manufacturerStats?.cap ?? 5,
                                      showPlayerManufacturer: newValue,
                                    },
                                  },
                                })
                              }
                            />
                          </div>
                        )}
                      </div>
                      <div className="space-y-3">
                        <SettingProp path="classHeaderStyle.estimatedLaps.enabled" />
                        {(settings.config.classHeaderStyle?.estimatedLaps
                          ?.enabled ??
                          false) && (
                          <div className="ml-2 pl-4 border-l-2 border-settings-boundary">
                            <SettingProp path="classHeaderStyle.estimatedLaps.numLaps" />
                          </div>
                        )}
                      </div>
                    </SettingsSection>

                    <SettingsSection title={t('common:settingsPage.columns')}>
                      <SettingToggleRow
                        title={t('settings.showColumnHeaders.title')}
                        description={t(
                          'settings.showColumnHeaders.description'
                        )}
                        enabled={
                          settings.config.stylingOptions?.columnHeaders
                            ?.enabled ?? false
                        }
                        onToggle={(newValue) =>
                          handleConfigChange({
                            stylingOptions: {
                              ...settings.config.stylingOptions,
                              columnHeaders: { enabled: newValue },
                            },
                          })
                        }
                      />
                    </SettingsSection>

                    <SettingsSection
                      title={t('common:settingsPage.driverPosition')}
                    >
                      <SettingToggleRow
                        title={t('settings.positionBackground.title')}
                        description={t(
                          'settings.positionBackground.description'
                        )}
                        enabled={
                          settings.config.stylingOptions?.driverPosition
                            ?.background ?? true
                        }
                        onToggle={(newValue) =>
                          handleConfigChange({
                            stylingOptions: {
                              ...settings.config.stylingOptions,
                              driverPosition: { background: newValue },
                            },
                          })
                        }
                      />
                    </SettingsSection>

                    <SettingsSection title={t('common:settingsPage.carNumber')}>
                      <SettingToggleRow
                        title={t('settings.numberBackground.title')}
                        description={t('settings.numberBackground.description')}
                        enabled={
                          settings.config.stylingOptions?.driverNumber
                            ?.background ?? true
                        }
                        onToggle={(newValue) =>
                          handleConfigChange({
                            stylingOptions: {
                              ...settings.config.stylingOptions,
                              driverNumber: {
                                ...settings.config.stylingOptions?.driverNumber,
                                background: newValue,
                              },
                            },
                          })
                        }
                      />
                      <SettingToggleRow
                        title={t('settings.numberLeftBorder.title')}
                        description={t('settings.numberLeftBorder.description')}
                        enabled={
                          settings.config.stylingOptions?.driverNumber
                            ?.border ?? true
                        }
                        onToggle={(newValue) =>
                          handleConfigChange({
                            stylingOptions: {
                              ...settings.config.stylingOptions,
                              driverNumber: {
                                ...settings.config.stylingOptions?.driverNumber,
                                border: newValue,
                              },
                            },
                          })
                        }
                      />
                    </SettingsSection>

                    <SettingsSection title={t('common:settingsPage.badges')}>
                      <SettingToggleRow
                        title={t('settings.minimalLicenseBadge.title')}
                        description={t(
                          'settings.minimalLicenseBadge.description'
                        )}
                        enabled={settings.config.stylingOptions?.badge ?? false}
                        onToggle={(newValue) =>
                          handleConfigChange({
                            stylingOptions: {
                              ...settings.config.stylingOptions,
                              badge: newValue,
                            },
                          })
                        }
                      />
                      <SettingToggleRow
                        title={t('settings.minimalStatusBadges.title')}
                        description={t(
                          'settings.minimalStatusBadges.description'
                        )}
                        enabled={
                          settings.config.stylingOptions?.statusBadges ?? false
                        }
                        onToggle={(newValue) =>
                          handleConfigChange({
                            stylingOptions: {
                              ...settings.config.stylingOptions,
                              statusBadges: newValue,
                            },
                          })
                        }
                      />
                      <SettingToggleRow
                        title={t('settings.minimalLapCountBadge.title')}
                        description={t(
                          'settings.minimalLapCountBadge.description'
                        )}
                        enabled={
                          settings.config.stylingOptions?.lapCount?.minimal ??
                          false
                        }
                        onToggle={(newValue) =>
                          handleConfigChange({
                            stylingOptions: {
                              ...settings.config.stylingOptions,
                              lapCount: { minimal: newValue },
                            },
                          })
                        }
                      />
                    </SettingsSection>
                  </div>
                )}

                {shownTab === 'visibility' && (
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

export const StandingsSettings = ({
  widgetId = SETTING_ID,
}: {
  widgetId?: string;
}) => <StandingsSettingsPage key={widgetId} widgetId={widgetId} />;
