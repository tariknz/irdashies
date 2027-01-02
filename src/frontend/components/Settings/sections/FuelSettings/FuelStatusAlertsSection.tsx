import { FuelWidgetSettings, getWidgetDefaultConfig } from '@irdashies/types';
import { useT } from '@irdashies/i18n';
import { SettingsSection } from '../../components/SettingSection';
import { settingPropFor } from '../../components/SettingProp';

const SettingProp = settingPropFor('fuel');

const defaultConfig = getWidgetDefaultConfig('fuel');

interface FuelStatusAlertsSectionProps {
  settings: FuelWidgetSettings;
  onChange: (change: Partial<FuelWidgetSettings['config']>) => void;
}

export const FuelStatusAlertsSection = ({
  settings,
  onChange,
}: FuelStatusAlertsSectionProps) => {
  const t = useT('widgets/fuel');
  return (
    <SettingsSection title={t('settings.alerts.title')}>
      <SettingProp path="showFuelStatusBorder" />

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-sm text-slate-300">
            {t('settings.alerts.greenThreshold')}
          </span>
          <div className="flex items-center gap-2">
            <input
              aria-label={t('settings.alerts.greenThreshold')}
              type="range"
              min="0"
              max="100"
              step="1"
              value={settings.config.fuelStatusThresholds?.green ?? 60}
              onChange={(e) => {
                const val = parseInt(e.target.value);
                onChange({
                  fuelStatusThresholds: {
                    ...defaultConfig.fuelStatusThresholds,
                    ...settings.config.fuelStatusThresholds,
                    green: val,
                  } as NonNullable<
                    FuelWidgetSettings['config']['fuelStatusThresholds']
                  >,
                });
              }}
              className="w-32 h-1.5 bg-settings-track rounded-lg appearance-none cursor-pointer"
            />
            <span className="text-xs text-slate-300 w-8 text-right">
              {settings.config.fuelStatusThresholds?.green ?? 60}%
            </span>
          </div>
        </div>

        <div className="flex items-center justify-between ">
          <span className="text-sm text-slate-300">
            {t('settings.alerts.amberThreshold')}
          </span>
          <div className="flex items-center gap-2">
            <input
              aria-label={t('settings.alerts.amberThreshold')}
              type="range"
              min="0"
              max="100"
              step="1"
              value={settings.config.fuelStatusThresholds?.amber ?? 30}
              onChange={(e) => {
                const val = parseInt(e.target.value);
                onChange({
                  fuelStatusThresholds: {
                    ...defaultConfig.fuelStatusThresholds,
                    ...settings.config.fuelStatusThresholds,
                    amber: val,
                  } as NonNullable<
                    FuelWidgetSettings['config']['fuelStatusThresholds']
                  >,
                });
              }}
              className="w-32 h-1.5 bg-settings-track rounded-lg appearance-none cursor-pointer"
            />
            <span className="text-xs text-slate-300 w-8 text-right">
              {settings.config.fuelStatusThresholds?.amber ?? 30}%
            </span>
          </div>
        </div>
      </div>
    </SettingsSection>
  );
};
