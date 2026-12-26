import { useId } from 'react';
import { Trans } from 'react-i18next';
import { BaseSettingsSection } from '../components/BaseSettingsSection';
import { SettingsSection } from '../components/SettingSection';
import { useT } from '@irdashies/i18n';
import { useDashboard } from '@irdashies/context';
import { getWidgetDefaultConfig } from '@irdashies/types';
import type { HeartRateWidgetSettings } from '@irdashies/types';

const SETTING_ID = 'heartrate';

const defaultConfig = getWidgetDefaultConfig('heartrate');

export const HeartRateSettings = ({
  widgetId = SETTING_ID,
}: {
  widgetId?: string;
}) => {
  const fieldId = useId();
  const t = useT('widgets/heartrate');
  const { currentDashboard } = useDashboard();
  const savedSettings = currentDashboard?.widgets.find(
    (w) => w.id === widgetId
  ) as HeartRateWidgetSettings | undefined;

  const settings: HeartRateWidgetSettings = {
    enabled: savedSettings?.enabled ?? false,
    config: savedSettings?.config ?? defaultConfig,
  };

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
        <SettingsSection title="HypeRate" scaleWidgetId={widgetId}>
          <div className="space-y-2">
            <label
              htmlFor={`${fieldId}-session`}
              className="text-sm text-slate-300"
            >
              {t('settings.sessionId.label')}
            </label>
            <input
              type="text"
              id={`${fieldId}-session`}
              aria-describedby={`${fieldId}-session-help`}
              value={settings.config.deviceId}
              placeholder={t('settings.sessionId.placeholder')}
              onChange={(e) =>
                handleConfigChange({ deviceId: e.target.value.trim() })
              }
              className="settings-field w-full"
            />
            <p
              id={`${fieldId}-session-help`}
              className="text-sm text-slate-400"
            >
              {t('settings.sessionId.description')}
            </p>
          </div>

          <div className="space-y-2">
            <label
              htmlFor={`${fieldId}-theme`}
              className="text-sm text-slate-300"
            >
              <Trans
                t={t}
                i18nKey="settings.widgetTheme.label"
                components={{ 1: <span className="text-slate-500" /> }}
              />
            </label>
            <input
              type="text"
              id={`${fieldId}-theme`}
              aria-describedby={`${fieldId}-theme-help`}
              value={settings.config.widgetUrl}
              placeholder={t('settings.widgetTheme.placeholder')}
              onChange={(e) =>
                handleConfigChange({ widgetUrl: e.target.value.trim() })
              }
              className="settings-field w-full"
            />
            <p id={`${fieldId}-theme-help`} className="text-sm text-slate-400">
              {t('settings.widgetTheme.description')}
            </p>
          </div>
        </SettingsSection>
      )}
    </BaseSettingsSection>
  );
};
