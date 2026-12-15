import { useDashboard } from '@irdashies/context';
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
  const { currentDashboard } = useDashboard();
  const savedSettings = currentDashboard?.widgets.find(
    (w) => w.id === widgetId
  ) as StrategyTimelineWidgetSettings | undefined;
  const settings = fromSaved(savedSettings);

  if (!currentDashboard) return <>Loading...</>;

  return (
    <BaseSettingsSection
      title="Strategy Timeline"
      description="The team's view of the race plan: who drives when, projected against the race so far, with clashes against driver availability. It can also be docked in the Gantry. Needs a race plan from Tools, Race Plan."
      settings={settings}
      widgetId={widgetId}
    >
      {(handleConfigChange) => (
        <SettingProps
          widget={SETTING_ID}
          config={settings.config}
          onChange={handleConfigChange}
        >
          <SettingsSection title="Display" scaleWidgetId={widgetId}>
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
