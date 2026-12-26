import { useStoredTab } from '../hooks/useStoredTab';
import { BaseSettingsSection } from '../components/BaseSettingsSection';
import { FasterCarsFromBehindWidgetSettings } from '@irdashies/types';
import { SessionVisibility } from '../components/SessionVisibility';
import { BadgeFormatPreview } from '../components/BadgeFormatPreview';
import { IRACING_BADGE_FORMATS } from '../components/badgeFormats';
import { FormatSelect } from '../components/FormatSelect';
import { DraggableSettingItem } from '../components/DraggableSettingItem';
import { SettingActionButton } from '../components/SettingActionButton';
import { SortableList } from '../../SortableList';
import { useDashboard } from '@irdashies/context';
import { fasterCarsConfig } from '../../FasterCarsFromBehind/hooks/useFasterCarsSettings';
import {
  FASTER_CARS_DISPLAY_ITEMS,
  normalizeFasterCarsDisplayOrder,
  type FasterCarsDisplayItem,
} from '../../FasterCarsFromBehind/displayOrder';
import { TabButton } from '../components/TabButton';
import { SettingsTabBar } from '../components/SettingsTabBar';
import { SettingsSection } from '../components/SettingSection';
import { SettingDivider } from '../components/SettingDivider';
import { SettingSliderRow } from '../components/SettingSliderRow';
import { SettingProps, settingPropFor } from '../components/SettingProp';
import { useT } from '@irdashies/i18n';

const SETTING_ID = 'fastercarsfrombehind';
const SettingProp = settingPropFor(SETTING_ID);

type FasterCarsConfig = FasterCarsFromBehindWidgetSettings['config'];

type IRacingBadgeFormat = (typeof IRACING_BADGE_FORMATS)[number];

interface DisplayItemSetting {
  id: FasterCarsDisplayItem;
  labelKey: string;
  configKey:
    'showClass' | 'showName' | 'showBadge' | 'showDistance' | 'showPosition';
}

const DISPLAY_ITEM_SETTINGS: Record<FasterCarsDisplayItem, DisplayItemSetting> =
  {
    class: {
      id: 'class',
      labelKey: 'settings.item.class',
      configKey: 'showClass',
    },
    driverName: {
      id: 'driverName',
      labelKey: 'common:settingsPage.driverName',
      configKey: 'showName',
    },
    badge: {
      id: 'badge',
      labelKey: 'common:settingsPage.rating',
      configKey: 'showBadge',
    },
    distance: {
      id: 'distance',
      labelKey: 'common:settingsPage.relative',
      configKey: 'showDistance',
    },
    position: {
      id: 'position',
      labelKey: 'common:settingsPage.position',
      configKey: 'showPosition',
    },
  };

interface DisplaySettingsListProps {
  config: FasterCarsConfig;
  handleConfigChange: (changes: Partial<FasterCarsConfig>) => void;
}

const DisplaySettingsList = ({
  config,
  handleConfigChange,
}: DisplaySettingsListProps) => {
  const t = useT('widgets/fastercarsfrombehind');
  const items = normalizeFasterCarsDisplayOrder(config.displayOrder).map(
    (id) => DISPLAY_ITEM_SETTINGS[id]
  );

  return (
    <SortableList
      items={items}
      onReorder={(newItems) =>
        handleConfigChange({ displayOrder: newItems.map((item) => item.id) })
      }
      renderItem={(setting, sortableProps) => {
        const isEnabled = !!config[setting.configKey];

        return (
          <DraggableSettingItem
            key={setting.id}
            label={t(setting.labelKey)}
            enabled={isEnabled}
            onToggle={(enabled) =>
              handleConfigChange({ [setting.configKey]: enabled })
            }
            sortableProps={sortableProps}
          >
            {setting.id === 'class' && isEnabled && (
              <SettingProp path="showClassPosition" variant="compact" />
            )}
            {setting.id === 'driverName' && isEnabled && (
              <SettingProp path="removeNumbersFromName" variant="compact" />
            )}
            {setting.id === 'badge' && isEnabled && (
              <FormatSelect
                label="iRacing"
                value={config.badgeFormat as IRacingBadgeFormat}
                options={IRACING_BADGE_FORMATS}
                renderOption={(format) => (
                  <BadgeFormatPreview format={format} />
                )}
                onChange={(badgeFormat) => handleConfigChange({ badgeFormat })}
              />
            )}
          </DraggableSettingItem>
        );
      }}
    />
  );
};

export const FasterCarsFromBehindSettings = ({
  widgetId = SETTING_ID,
}: {
  widgetId?: string;
}) => {
  const t = useT('widgets/fastercarsfrombehind');
  const { currentDashboard } = useDashboard();
  const savedWidget = currentDashboard?.widgets.find((w) => w.id === widgetId);
  const settings: FasterCarsFromBehindWidgetSettings = {
    enabled: savedWidget?.enabled ?? false,
    config: fasterCarsConfig(savedWidget?.config),
  };

  const [activeTab, setActiveTab] = useStoredTab('fasterCarsFromBehindTab', [
    'display',
    'visibility',
  ]);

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
                      config={settings.config}
                      handleConfigChange={handleConfigChange}
                    />

                    <SettingActionButton
                      label={t('common:settingsPage.resetToDefaultOrder')}
                      onClick={() =>
                        handleConfigChange({
                          displayOrder: [...FASTER_CARS_DISPLAY_ITEMS],
                        })
                      }
                    />

                    <SettingSliderRow
                      title={t('settings.distanceThreshold.title')}
                      description={t('settings.distanceThreshold.description')}
                      value={Math.abs(settings.config.distanceThreshold)}
                      units={t('common:unit.seconds')}
                      min={0.3}
                      max={20}
                      step={0.1}
                      onChange={(v) =>
                        handleConfigChange({ distanceThreshold: v })
                      }
                    />

                    <SettingProp path="numberDriversBehind" />

                    <SettingProp path="alignDriverBoxes" />

                    <SettingProp path="closestDriverBox" />

                    <SettingProp path="progressBarPosition" />

                    <SettingProp path="onlyShowFasterClasses" />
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
