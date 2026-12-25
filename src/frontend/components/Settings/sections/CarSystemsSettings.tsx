import { useStoredTab } from '../hooks/useStoredTab';
import { useT } from '@irdashies/i18n';
import { BaseSettingsSection } from '../components/BaseSettingsSection';
import {
  CAR_SYSTEM_ADJUSTMENTS,
  CarSystemsWidgetSettings,
  carSystemIsRenamedSomewhere,
  getWidgetDefaultConfig,
} from '@irdashies/types';
import { useDashboard } from '@irdashies/context';
import { TabButton } from '../components/TabButton';
import { SettingsTabBar } from '../components/SettingsTabBar';
import { SessionVisibility } from '../components/SessionVisibility';
import { SettingsSection } from '../components/SettingSection';
import { SettingToggleRow } from '../components/SettingToggleRow';
import { SettingDivider } from '../components/SettingDivider';
import { SettingProps, settingPropFor } from '../components/SettingProp';

const SETTING_ID = 'carsystems';
const SettingProp = settingPropFor(SETTING_ID);

const defaultConfig = getWidgetDefaultConfig('carsystems');

/**
 * Rows offered in settings: every adjustment in the catalogue. `dcPeakBrakeBias`
 * used to be withheld here because it shared the brake bias row, which it no
 * longer does — it is a rear brake valve on one car and brake migration on
 * another, and never a bias split.
 */
const SELECTABLE_ROWS = CAR_SYSTEM_ADJUSTMENTS;

export const CarSystemsSettings = ({
  widgetId = SETTING_ID,
}: {
  widgetId?: string;
}) => {
  const t = useT('widgets/carsystems');
  const { currentDashboard } = useDashboard();

  const savedSettings = currentDashboard?.widgets.find(
    (w) => w.id === widgetId
  ) as CarSystemsWidgetSettings | undefined;

  const settings: CarSystemsWidgetSettings = {
    id: SETTING_ID,
    enabled: savedSettings?.enabled ?? false,
    config:
      (savedSettings?.config as CarSystemsWidgetSettings['config']) ??
      defaultConfig,
  };

  const [activeTab, setActiveTab] = useStoredTab('carSystemsTab', [
    'options',
    'visibility',
  ]);

  if (!currentDashboard) return <>{t('common:action.loading')}</>;

  const rows = settings.config.rows ?? [];

  /**
   * Rows keep catalogue order rather than the order they were toggled on, so
   * the table reads the same however the user arrived at their selection.
   */
  const toggleRow = (
    key: string,
    enabled: boolean,
    handleConfigChange: (change: Partial<typeof settings.config>) => void
  ) => {
    const next = enabled
      ? SELECTABLE_ROWS.filter(
          (adjustment) =>
            adjustment.key === key || rows.includes(adjustment.key)
        ).map((adjustment) => adjustment.key)
      : rows.filter((row) => row !== key);
    handleConfigChange({ rows: next });
  };

  return (
    <BaseSettingsSection
      title={t('settings.page.title')}
      description={t('settings.page.description')}
      settings={settings as CarSystemsWidgetSettings}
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
              {activeTab === 'options' && (
                <>
                  <SettingsSection
                    title={t('common:settingsPage.display')}
                    scaleWidgetId={widgetId}
                  >
                    <SettingProp path="layout" />
                    {settings.config.layout !== 'brakeBias' && (
                      <SettingProp path="labelStyle" />
                    )}
                    <SettingProp path="background.opacity" />
                    <SettingProp path="showUnsupportedRows" />
                    <SettingProp path="showOffRows" />
                  </SettingsSection>

                  <SettingsSection title={t('settings.systems')}>
                    {SELECTABLE_ROWS.map((adjustment) => (
                      <SettingToggleRow
                        key={adjustment.key}
                        title={t(adjustment.labelKey)}
                        // Settings configures every car at once, so rows keep
                        // their catalogue name here. Saying so matters for the
                        // ones a car renames, otherwise the driver enables "ABS"
                        // and a column headed MIGR appears.
                        description={
                          carSystemIsRenamedSomewhere(adjustment.key)
                            ? t('settings.system.differentNames.description')
                            : undefined
                        }
                        enabled={rows.includes(adjustment.key)}
                        onToggle={(v) =>
                          toggleRow(adjustment.key, v, handleConfigChange)
                        }
                      />
                    ))}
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
