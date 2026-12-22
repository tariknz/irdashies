import { FuelWidgetSettings } from '@irdashies/types';
import { useT } from '@irdashies/i18n';
import { SettingsSection } from '../../components/SettingSection';
import { SettingNumberRow } from '../../components/SettingNumberRow';
import { SettingSelectRow } from '../../components/SettingSelectRow';
import { settingPropFor } from '../../components/SettingProp';

const SettingProp = settingPropFor('fuel');

interface PitStrategySectionProps {
  settings: FuelWidgetSettings;
  onChange: (change: Partial<FuelWidgetSettings['config']>) => void;
}

export const PitStrategySection = ({
  settings,
  onChange,
}: PitStrategySectionProps) => {
  const t = useT('widgets/fuel');
  return (
    <SettingsSection title={t('settings.pitStrategy.title')}>
      <SettingProp path="enableTargetPitLap" />

      {settings.config.enableTargetPitLap && (
        <SettingsSection>
          <SettingNumberRow
            title={t('settings.targetPitLap.title')}
            description={t('settings.targetPitLap.description')}
            value={settings.config.targetPitLap ?? 15}
            min={1}
            max={200}
            step={1}
            onChange={(e) => onChange({ targetPitLap: e || 1 })}
          />

          <SettingSelectRow<'avg' | 'avg10' | 'last' | 'max' | 'min' | 'qual'>
            title={t('settings.calculatedFrom.title')}
            description={t('settings.calculatedFrom.description')}
            value={settings.config.targetPitLapBasis ?? 'avg'}
            options={[
              {
                label: t('settings.calculatedFrom.average', {
                  laps: settings.config.avgLapsCount,
                }),
                value: 'avg',
              },
              { label: t('settings.calculatedFrom.average10'), value: 'avg10' },
              { label: t('common:settingsPage.lastLap'), value: 'last' },
              { label: t('settings.calculatedFrom.max'), value: 'max' },
              { label: t('settings.calculatedFrom.min'), value: 'min' },
              { label: t('settings.grid.qualifyMax'), value: 'qual' },
            ]}
            onChange={(e) =>
              onChange({
                targetPitLapBasis:
                  e as FuelWidgetSettings['config']['targetPitLapBasis'],
              })
            }
          />
        </SettingsSection>
      )}
    </SettingsSection>
  );
};
