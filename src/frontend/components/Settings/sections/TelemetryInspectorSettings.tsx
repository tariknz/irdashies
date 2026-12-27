import { SettingsSection } from '../components/SettingSection';
import { useState } from 'react';
import { getWidgetDefaultConfig } from '@irdashies/types';
import { useT } from '@irdashies/i18n';
import {
  SESSION_PROPERTIES,
  TELEMETRY_PROPERTIES,
  watchedLabel,
} from '../../TelemetryInspector/quickProperties';
import { BaseSettingsSection } from '../components/BaseSettingsSection';
import { useDashboard } from '@irdashies/context';
import { TrashIcon, PlusIcon } from '@phosphor-icons/react';

const SETTING_ID = 'telemetryinspector';

interface PropertyConfig {
  source: 'telemetry' | 'session';
  path: string;
  label?: string;
}

interface TelemetryInspectorConfig {
  background?: { opacity: number };
  properties?: PropertyConfig[];
}

interface TelemetryInspectorWidgetSettings {
  enabled: boolean;
  config: TelemetryInspectorConfig;
}

const defaultConfig = getWidgetDefaultConfig('telemetryinspector');

export const TelemetryInspectorSettings = ({
  embedded = false,
}: {
  embedded?: boolean;
}) => {
  const t = useT('widgets/telemetryinspector');
  const GroupHeading = embedded ? 'h4' : 'h3';
  const { currentDashboard } = useDashboard();
  const savedSettings = currentDashboard?.widgets.find(
    (w) => w.id === SETTING_ID
  ) as TelemetryInspectorWidgetSettings | undefined;
  const settings: TelemetryInspectorWidgetSettings = {
    enabled: savedSettings?.enabled ?? false,
    config:
      (savedSettings?.config as TelemetryInspectorConfig) ?? defaultConfig,
  };

  const [newProperty, setNewProperty] = useState<PropertyConfig>({
    source: 'telemetry',
    path: '',
    label: '',
  });

  if (!currentDashboard) {
    return <>{t('common:action.loading')}</>;
  }

  return (
    <BaseSettingsSection
      headingLevel={embedded ? 'h3' : 'h2'}
      disableInternalScroll={embedded}
      title={t('settings.page.title')}
      description={t('settings.page.description')}
      settings={settings}
      widgetId={SETTING_ID}
      previewWidgetId={SETTING_ID}
    >
      {(handleConfigChange) => {
        const properties = settings.config.properties ?? [];

        const addProperty = (prop: PropertyConfig) => {
          const alreadyExists = properties.some(
            (existing) =>
              existing.source === prop.source && existing.path === prop.path
          );
          if (alreadyExists) return;

          const newProperties = [...properties, prop];
          handleConfigChange({ properties: newProperties });
          setNewProperty({ source: 'telemetry', path: '', label: '' });
        };

        const removeProperty = (index: number) => {
          const newProperties = properties.filter((_, i) => i !== index);
          handleConfigChange({ properties: newProperties });
        };

        return (
          <div className="space-y-4">
            <SettingsSection
              title={t('settings.watched.title', { total: properties.length })}
              headingLevel={GroupHeading}
              scaleWidgetId={SETTING_ID}
            >
              {properties.length === 0 ? (
                <p className="text-sm text-slate-400">
                  {t('settings.watched.empty')}
                </p>
              ) : (
                <div className="space-y-1 max-h-48 overflow-y-auto">
                  {properties.map((prop, index) => {
                    const label = watchedLabel(prop, t);
                    return (
                      <div
                        key={`${prop.source}-${prop.path}-${index}`}
                        className="flex items-center justify-between gap-2 border-b border-slate-700 py-1.5"
                      >
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <span
                            className={`text-xs px-1.5 py-0.5 rounded ${
                              prop.source === 'telemetry'
                                ? 'bg-accent-600 text-on-accent'
                                : 'bg-green-600 text-green-100'
                            }`}
                          >
                            {t(
                              prop.source === 'telemetry'
                                ? 'settings.source.telemetry.short'
                                : 'settings.source.session.short'
                            )}
                          </span>
                          <span className="text-sm text-slate-300">
                            {label || prop.path}
                          </span>
                          {label && (
                            <span className="text-xs text-slate-500">
                              ({prop.path})
                            </span>
                          )}
                        </div>
                        <button
                          onClick={() => removeProperty(index)}
                          type="button"
                          aria-label={t('settings.watched.remove.ariaLabel', {
                            label: label || prop.path,
                          })}
                          className="settings-button h-9 w-9 shrink-0 p-0"
                        >
                          <TrashIcon size={16} className="text-red-400" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </SettingsSection>

            <div className="space-y-2 border-t border-settings-boundary pt-4">
              <GroupHeading className="text-sm font-semibold text-slate-200">
                {t('settings.addCustom.title')}
              </GroupHeading>
              <div className="grid grid-cols-2 items-end gap-3">
                <label className="flex min-w-0 flex-col gap-1 text-sm text-slate-300">
                  {t('common:settingsPage.source')}
                  <select
                    value={newProperty.source}
                    onChange={(e) =>
                      setNewProperty({
                        ...newProperty,
                        source: e.target.value as 'telemetry' | 'session',
                      })
                    }
                    className="settings-field"
                  >
                    <option value="telemetry">
                      {t('settings.source.telemetry.label')}
                    </option>
                    <option value="session">
                      {t('common:settingsPage.session')}
                    </option>
                  </select>
                </label>
                <label className="flex min-w-0 flex-col gap-1 text-sm text-slate-300">
                  {t('settings.addCustom.path.label')}
                  <input
                    type="text"
                    placeholder={t('settings.addCustom.path.placeholder')}
                    value={newProperty.path}
                    onChange={(e) =>
                      setNewProperty({ ...newProperty, path: e.target.value })
                    }
                    className="settings-field w-full"
                  />
                </label>
                <label className="flex min-w-0 flex-col gap-1 text-sm text-slate-300">
                  {t('settings.addCustom.label.placeholder')}
                  <input
                    type="text"
                    placeholder={t('settings.addCustom.label.placeholder')}
                    value={newProperty.label ?? ''}
                    onChange={(e) =>
                      setNewProperty({ ...newProperty, label: e.target.value })
                    }
                    className="settings-field w-full"
                  />
                </label>
                <button
                  onClick={() => {
                    if (newProperty.path) {
                      addProperty(newProperty);
                    }
                  }}
                  disabled={!newProperty.path}
                  type="button"
                  className="settings-button-primary"
                >
                  <PlusIcon size={16} /> {t('settings.addCustom.submit')}
                </button>
              </div>
            </div>

            <div className="space-y-2 border-t border-settings-boundary pt-4">
              <GroupHeading className="text-sm font-semibold text-slate-200">
                {t('settings.quickAdd.telemetry')}
              </GroupHeading>
              <div className="flex flex-wrap gap-1">
                {TELEMETRY_PROPERTIES.map((prop) => (
                  <button
                    key={prop.path}
                    onClick={() =>
                      addProperty({
                        source: 'telemetry',
                        path: prop.path,
                        label: prop.saved,
                      })
                    }
                    disabled={properties.some(
                      (existing) =>
                        existing.source === 'telemetry' &&
                        existing.path === prop.path
                    )}
                    className="settings-button"
                  >
                    {t(prop.labelKey)}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <GroupHeading className="text-sm font-semibold text-slate-200">
                {t('settings.quickAdd.session')}
              </GroupHeading>
              <div className="flex flex-wrap gap-1">
                {SESSION_PROPERTIES.map((prop) => (
                  <button
                    key={prop.path}
                    onClick={() =>
                      addProperty({
                        source: 'session',
                        path: prop.path,
                        label: prop.saved,
                      })
                    }
                    disabled={properties.some(
                      (existing) =>
                        existing.source === 'session' &&
                        existing.path === prop.path
                    )}
                    className="settings-button"
                  >
                    {t(prop.labelKey)}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between border-t border-settings-boundary pt-4">
              <span className="text-sm text-slate-300">
                {t('common:settingsPage.backgroundOpacity')}
              </span>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  aria-label={t('common:settingsPage.backgroundOpacity')}
                  min="0"
                  max="100"
                  value={settings.config.background?.opacity ?? 80}
                  onChange={(e) =>
                    handleConfigChange({
                      background: { opacity: parseInt(e.target.value) },
                    })
                  }
                  className="w-20 h-2 bg-settings-track rounded-lg appearance-none cursor-pointer"
                />
                <span className="text-xs text-slate-400 w-8">
                  {settings.config.background?.opacity ?? 80}%
                </span>
              </div>
            </div>
          </div>
        );
      }}
    </BaseSettingsSection>
  );
};
