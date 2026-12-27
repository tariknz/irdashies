import { useStoredTab } from '../hooks/useStoredTab';
import { useT } from '@irdashies/i18n';
import { BaseSettingsSection } from '../components/BaseSettingsSection';
import {
  ShiftLightWidgetSettings,
  getWidgetDefaultConfig,
  type ShiftPointSettings,
} from '@irdashies/types';
import { useDashboard, useSessionStore } from '@irdashies/context';
import { SessionVisibility } from '../components/SessionVisibility';
import { SettingsSection } from '../components/SettingSection';
import { SettingDivider } from '../components/SettingDivider';
import { TabButton } from '../components/TabButton';
import { SettingsTabBar } from '../components/SettingsTabBar';
import { SettingProps, settingPropFor } from '../components/SettingProp';
import {
  CustomShiftPointsSection,
  DEFAULT_SHIFT_RPM_RATIO,
} from '../components/CustomShiftPointsSection';

const SETTING_ID = 'shiftlight';
const SettingProp = settingPropFor(SETTING_ID);

/**
 * The car being driven, when the sim names it by model.
 *
 * The car list comes from the bundled iRacing car data, so an LMU car can
 * never be picked from it. LMU sets CarModel, which is also the key the widget
 * looks custom shift points up by there (see useTachometerData), and the
 * session already holds what a new entry needs: the rev limit, the gear count
 * and the shift point the bridge settled on for that car.
 */
const useCurrentModelCar = () => {
  const carId = useSessionStore((state) => {
    const info = state.session?.DriverInfo;
    return info?.Drivers?.find((d) => d.CarIdx === info.DriverCarIdx)?.CarModel;
  });
  const redlineRpm = useSessionStore(
    (state) => state.session?.DriverInfo?.DriverCarRedLine
  );
  const gearCount = useSessionStore(
    (state) => state.session?.DriverInfo?.DriverCarGearNumForward
  );
  const shiftRpm = useSessionStore(
    (state) => state.session?.DriverInfo?.DriverCarSLShiftRPM
  );
  if (!carId) return undefined;
  const redline = redlineRpm || 8000;
  return {
    carId,
    redlineRpm: redline,
    gearCount: gearCount || 6,
    shiftRpm: shiftRpm || Math.round(redline * DEFAULT_SHIFT_RPM_RATIO),
  };
};

const ShiftLightShiftPoints = ({
  shiftPoints,
  onChange,
}: {
  shiftPoints: ShiftPointSettings;
  onChange: (shiftPoints: ShiftPointSettings) => void;
}) => {
  const t = useT('widgets/shiftlight');
  const currentModelCar = useCurrentModelCar();
  return (
    <CustomShiftPointsSection
      shiftPoints={shiftPoints}
      onChange={onChange}
      enableDescription={t('settings.customShiftPoints.description')}
      currentModelCar={currentModelCar}
    />
  );
};

const defaultConfig = getWidgetDefaultConfig('shiftlight');

export const ShiftLightSettings = ({
  widgetId = SETTING_ID,
}: {
  widgetId?: string;
}) => {
  const t = useT('widgets/shiftlight');
  const { currentDashboard } = useDashboard();
  const savedSettings = currentDashboard?.widgets.find(
    (w) => w.id === widgetId
  ) as ShiftLightWidgetSettings | undefined;
  const settings: ShiftLightWidgetSettings = {
    enabled: savedSettings?.enabled ?? false,
    config:
      (savedSettings?.config as ShiftLightWidgetSettings['config']) ??
      defaultConfig,
  };

  const [activeTab, setActiveTab] = useStoredTab('shiftlightTab', [
    'display',
    'options',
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
      {(handleConfigChange) => {
        const config = settings.config;

        return (
          <SettingProps
            widget={SETTING_ID}
            config={settings.config}
            onChange={handleConfigChange}
          >
            <div className="space-y-6">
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
                  {t('common:settingsPage.tab.customShiftPoints')}
                </TabButton>
                <TabButton
                  id="visibility"
                  activeTab={activeTab}
                  setActiveTab={setActiveTab}
                >
                  {t('common:settingsPage.tab.visibility')}
                </TabButton>
              </SettingsTabBar>

              {activeTab === 'display' && (
                <>
                  <SettingsSection
                    title={t('common:settingsPage.display')}
                    scaleWidgetId={widgetId}
                  >
                    <SettingProp path="background.opacity" />

                    <SettingProp path="showRpmText" />
                  </SettingsSection>
                </>
              )}

              {activeTab === 'options' && (
                <SettingsSection
                  title={t('common:settingsPage.customShiftPoints')}
                >
                  <ShiftLightShiftPoints
                    shiftPoints={config.shiftPointSettings}
                    onChange={(shiftPointSettings) =>
                      handleConfigChange({ shiftPointSettings })
                    }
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

                  <SettingDivider />

                  <SettingProp path="showOnlyWhenOnTrack" />
                </SettingsSection>
              )}
            </div>
          </SettingProps>
        );
      }}
    </BaseSettingsSection>
  );
};
