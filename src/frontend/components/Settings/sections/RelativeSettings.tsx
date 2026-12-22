import { useStoredTab } from '../hooks/useStoredTab';
import { useState } from 'react';
import { BaseSettingsSection } from '../components/BaseSettingsSection';
import { useDashboard } from '@irdashies/context';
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
import { FormatSelect } from '../components/FormatSelect';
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
  label: string;
  configKey: keyof RelativeWidgetSettings['config'];
  hasSubSetting?: boolean;
}

const sortableSettings: SortableSetting[] = [
  { id: 'position', label: 'Position', configKey: 'position' },
  { id: 'carNumber', label: 'Car Number', configKey: 'carNumber' },
  { id: 'countryFlags', label: 'Country Flags', configKey: 'countryFlags' },
  {
    id: 'driverName',
    label: 'Driver Name',
    configKey: 'driverName',
    hasSubSetting: true,
  },
  { id: 'teamName', label: 'Team Name', configKey: 'teamName' },
  {
    id: 'pitStatus',
    label: 'Pit Status',
    configKey: 'pitStatus',
    hasSubSetting: true,
  },
  {
    id: 'carManufacturer',
    label: 'Car Manufacturer',
    configKey: 'carManufacturer',
    hasSubSetting: true,
  },
  { id: 'driverTag', label: 'Driver Tag', configKey: 'driverTag' },
  { id: 'badge', label: 'Rating', configKey: 'badge' },
  { id: 'iratingChange', label: 'iRating Change', configKey: 'iratingChange' },
  {
    id: 'positionChange',
    label: 'Position Change',
    configKey: 'positionChange',
  },
  { id: 'delta', label: 'Relative', configKey: 'delta' },
  { id: 'fastestTime', label: 'Best Time', configKey: 'fastestTime' },
  { id: 'lastTime', label: 'Last Time', configKey: 'lastTime' },
  {
    id: 'avgLapTime',
    label: 'Average Lap Time',
    configKey: 'avgLapTime',
    hasSubSetting: true,
  },
  {
    id: 'compound',
    label: 'Tire Compound',
    configKey: 'compound',
    hasSubSetting: true,
  },
  {
    id: 'lapTimeDeltas',
    label: 'Lap Delta',
    configKey: 'lapTimeDeltas',
    hasSubSetting: true,
  },
  { id: 'pushToPass', label: 'Push to Pass', configKey: 'pushToPass' },
  { id: 'trackLimits', label: 'Track Limits', configKey: 'trackLimits' },
  {
    id: 'lmuVirtualEnergy',
    label: 'LMU Virtual Energy',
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
            label={setting.label}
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
                <SettingProp path="compound.showLetters" variant="compact" />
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
                <SettingProp
                  path="carManufacturer.hideIfSingleMake"
                  variant="compact"
                />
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
    return <>Loading...</>;
  }

  return (
    <BaseSettingsSection
      title="Relative"
      description="Configure the relative timing display settings."
      settings={settings}
      widgetId={widgetId}
    >
      {(handleConfigChange) => {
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
                  Display
                </TabButton>
                <TabButton
                  id="options"
                  activeTab={activeTab}
                  setActiveTab={setActiveTab}
                >
                  Options
                </TabButton>
                <TabButton
                  id="header"
                  activeTab={activeTab}
                  setActiveTab={setActiveTab}
                >
                  Header
                </TabButton>
                <TabButton
                  id="footer"
                  activeTab={activeTab}
                  setActiveTab={setActiveTab}
                >
                  Footer
                </TabButton>
                <TabButton
                  id="styling"
                  activeTab={activeTab}
                  setActiveTab={setActiveTab}
                >
                  Styling
                </TabButton>
                <TabButton
                  id="visibility"
                  activeTab={activeTab}
                  setActiveTab={setActiveTab}
                >
                  Visibility
                </TabButton>
              </SettingsTabBar>

              <div>
                {activeTab === 'display' && (
                  <>
                    <SettingsSection title="Display" scaleWidgetId={widgetId}>
                      <h4 className="text-md font-medium text-slate-200">
                        Display Order
                      </h4>
                      <DisplaySettingsList
                        itemsOrder={itemsOrder}
                        onReorder={handleDisplayOrderChange}
                        settings={settings}
                        handleConfigChange={handleConfigChange}
                      />

                      <SettingActionButton
                        label="Reset to Default Order"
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
                    <SettingsSection title="Driver Standings">
                      <SettingProp path="buffer" />
                      <SettingProp path="useLivePosition" />
                      <SettingProp path="radio.persistenceSeconds" />
                    </SettingsSection>

                    <SettingDivider />

                    <SettingsSection title="Title Bar">
                      <SettingProp path="titleBar.enabled" />

                      {settings.config.titleBar.enabled && (
                        <SettingsSection variant="inline">
                          <SettingProp path="titleBar.progressBar.enabled" />
                        </SettingsSection>
                      )}
                    </SettingsSection>

                    <SettingDivider />

                    <SettingsSection title="Background">
                      <SettingProp path="background.opacity" />
                      <SettingProp path="foreground.opacity" />
                      <SettingProp path="rowSeparators" />
                    </SettingsSection>

                    <SettingDivider />

                    <SettingsSection title="Relative Time">
                      <SettingProp path="delta.precision" />
                    </SettingsSection>
                  </>
                )}

                {activeTab === 'header' && (
                  <SettingsSection title="Header Bar">
                    <SettingProp path="headerBar.enabled" />

                    {settings.config.headerBar.enabled && (
                      <>
                        <SessionBarItemsList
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
                          label="Reset to Default Order"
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
                  <SettingsSection title="Footer Bar">
                    <SettingProp path="footerBar.enabled" />

                    {settings.config.footerBar.enabled && (
                      <>
                        <SessionBarItemsList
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
                          label="Reset to Default Order"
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
                    <SettingsSection title="Driver Position">
                      <SettingProp path="stylingOptions.driverPosition.background" />
                    </SettingsSection>

                    <SettingsSection title="Car Number">
                      <SettingProp path="stylingOptions.driverNumber.background" />
                      <SettingProp path="stylingOptions.driverNumber.border" />
                    </SettingsSection>

                    <SettingsSection title="Badges">
                      <SettingProp path="stylingOptions.badge" />
                      <SettingProp path="stylingOptions.statusBadges" />
                    </SettingsSection>

                    <SettingsSection title="Flag Contour">
                      <SettingProp path="stylingOptions.flagContour.enabled" />
                      {settings.config.stylingOptions?.flagContour?.enabled && (
                        <SettingProp path="stylingOptions.flagContour.borderWidth" />
                      )}
                    </SettingsSection>
                  </div>
                )}

                {activeTab === 'visibility' && (
                  <SettingsSection title="Session Visibility">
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
