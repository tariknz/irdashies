import { useT } from '@irdashies/i18n';
import { useDashboard, useSessionDrivers } from '@irdashies/context';
import defaults from '../../../../types/widgets/pitstrategy';
import { BaseSettingsSection } from '../components/BaseSettingsSection';
import { SettingProps, settingPropFor } from '../components/SettingProp';
import { SettingsSection } from '../components/SettingSection';
import { SettingSelectRow } from '../components/SettingSelectRow';

const Prop = settingPropFor('pitstrategy');
export function PitStrategySettings({
  widgetId = 'pitstrategy',
}: {
  widgetId?: string;
}) {
  const t = useT('widgets/pitstrategy');
  const { currentDashboard } = useDashboard();
  const drivers = useSessionDrivers();
  const saved = currentDashboard?.widgets.find((w) => w.id === widgetId);
  const config = { ...defaults.config, ...saved?.config };
  const classes = new Set([
    config.className,
    ...(drivers ?? [])
      .filter((d) => !d.CarIsPaceCar && !d.IsSpectator)
      .map((d) => d.CarClassShortName),
  ]);
  return (
    <BaseSettingsSection
      title={t('settings.title')}
      description={t('settings.description')}
      settings={{ id: widgetId, enabled: saved?.enabled ?? false, config }}
      widgetId={widgetId}
    >
      {(change) => (
        <SettingProps widget="pitstrategy" config={config} onChange={change}>
          <SettingsSection
            title={t('settings.display')}
            scaleWidgetId={widgetId}
          >
            <Prop path="mode" />
            {config.mode === 'class' && (
              <>
                <SettingSelectRow
                  title={t('settings.class')}
                  value={config.className}
                  onChange={(className) => change({ className })}
                  options={[
                    { value: '', label: t('settings.auto') },
                    ...Array.from(classes)
                      .filter(Boolean)
                      .map((value) => ({ label: value, value })),
                  ]}
                />
                <Prop path="pageSeconds" />
              </>
            )}
          </SettingsSection>
          <SettingsSection title={t('settings.race')}>
            <Prop path="compulsoryStops" />
            <Prop path="laneLoss" />
          </SettingsSection>
        </SettingProps>
      )}
    </BaseSettingsSection>
  );
}
