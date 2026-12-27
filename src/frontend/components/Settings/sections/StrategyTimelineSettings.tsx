import { useDashboard } from '@irdashies/context';
import { useT } from '@irdashies/i18n';
import {
  getWidgetDefaultConfig,
  type StrategyTimelineWidgetSettings,
} from '@irdashies/types';
import { BaseSettingsSection } from '../components/BaseSettingsSection';
import { SettingProps, settingPropFor } from '../components/SettingProp';
import { SettingsSection } from '../components/SettingSection';

const SETTING_ID = 'strategytimeline';
const SettingProp = settingPropFor(SETTING_ID);

const defaultConfig = getWidgetDefaultConfig(SETTING_ID);

const fromSaved = (
  saved: StrategyTimelineWidgetSettings | undefined
): StrategyTimelineWidgetSettings => ({
  id: SETTING_ID,
  enabled: saved?.enabled ?? false,
  config: saved?.config ?? defaultConfig,
});

export const StrategyTimelineSettings = ({
  widgetId = SETTING_ID,
}: {
  widgetId?: string;
}) => {
  const t = useT('widgets/strategytimeline');
  const { currentDashboard } = useDashboard();
  const savedSettings = currentDashboard?.widgets.find(
    (w) => w.id === widgetId
  ) as StrategyTimelineWidgetSettings | undefined;
  const settings = fromSaved(savedSettings);

  if (!currentDashboard) return <>{t('common:action.loading')}</>;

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
          <SettingsSection
            title={t('common:settingsPage.display')}
            scaleWidgetId={widgetId}
          >
            <SettingProp path="showElapsedTime" />
            <SettingProp path="showStrip" />
            <SettingProp path="showDoneStints" />
            <SettingProp path="showStops" />
            <SettingProp path="background.opacity" />
          </SettingsSection>
        </SettingProps>
      )}
    </BaseSettingsSection>
  );
};
