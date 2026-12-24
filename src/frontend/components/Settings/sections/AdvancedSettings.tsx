import { useState } from 'react';
import { useDashboard } from '@irdashies/context';
import {
  UploadSimpleIcon,
  DownloadSimpleIcon,
  FolderOpenIcon,
  FileTextIcon,
} from '@phosphor-icons/react';
import { TelemetryInspectorSettings } from './TelemetryInspectorSettings';
import { ChromiumFlagsSettings } from './ChromiumFlagsSettings';
import { TabButton } from '../components/TabButton';
import { SettingsTabBar } from '../components/SettingsTabBar';
import { SettingsTabType } from '@irdashies/types';
import { ConfirmDialog } from '../components/ConfirmDialog';
import logger from '@irdashies/utils/logger';
import { useT } from '@irdashies/i18n';

/**
 * The Advanced error showing, as its text key. The text is looked up when
 * drawn, so it follows a language change, and `aria-invalid` comes from the
 * key rather than the words, which differ in every language.
 */
type AdvancedError =
  | 'advanced.invalidJson.save'
  | 'advanced.invalidJson.export'
  | 'advanced.exportError'
  | 'advanced.resetError';

const isInvalidJson = (error: AdvancedError | null): boolean =>
  error === 'advanced.invalidJson.save' ||
  error === 'advanced.invalidJson.export';

export const AdvancedSettings = () => {
  const t = useT('settings');
  const { currentDashboard, onDashboardUpdated, resetDashboard, bridge } =
    useDashboard();
  const [dashboardInput, setDashboardInput] = useState<string | undefined>(
    JSON.stringify(currentDashboard, undefined, 2)
  );
  const [activeTab, setActiveTab] = useState<SettingsTabType>('dashboard');

  const [resetScope, setResetScope] = useState<'configs' | 'all' | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<AdvancedError | null>(null);

  if (!currentDashboard || !onDashboardUpdated) {
    return <>{t('common:action.loading')}</>;
  }

  const onInputUpdated = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setDashboardInput(e.target.value);
    setError(null);
  };

  const handleSave = () => {
    if (!dashboardInput) {
      return;
    }

    try {
      const dashboard = JSON.parse(dashboardInput);
      onDashboardUpdated(dashboard, { forceReload: true });
    } catch (e) {
      logger.error(e);
      setError('advanced.invalidJson.save');
    }
  };

  const handleExport = async () => {
    if (!dashboardInput) return;
    try {
      const dashboard = JSON.parse(dashboardInput);
      await bridge.exportDashboardToFile(dashboard);
    } catch (e) {
      logger.error('Export failed:', e);
      setError(
        e instanceof SyntaxError
          ? 'advanced.invalidJson.export'
          : 'advanced.exportError'
      );
    }
  };

  const handleImport = async () => {
    const imported = await bridge.importDashboardFromFile();
    if (imported) {
      setDashboardInput(JSON.stringify(imported, undefined, 2));
      onDashboardUpdated(imported, { forceReload: true });
    }
  };

  const handleReset = async () => {
    if (!resetScope || pending) return;
    const all = resetScope === 'all';
    setResetScope(null);
    setPending(true);
    setError(null);
    try {
      const result = await resetDashboard(all);
      setDashboardInput(JSON.stringify(result, undefined, 2));
    } catch (e) {
      logger.error('Failed to reset dashboard:', e);
      setError('advanced.resetError');
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="flex flex-col h-full">
      <div className="flex-none border-b border-slate-700 px-1 pb-5 pt-1">
        <h2 className="mb-1 text-xl font-semibold tracking-tight text-white">
          {t('advanced.title')}
        </h2>
        <p className="text-slate-400 text-sm">{t('advanced.description')}</p>
      </div>

      <div className="flex-none mt-4 px-4">
        <SettingsTabBar>
          <TabButton
            id="dashboard"
            activeTab={activeTab}
            setActiveTab={setActiveTab}
          >
            {t('advanced.tab.dashboard')}
          </TabButton>
          <TabButton
            id="telemetry"
            activeTab={activeTab}
            setActiveTab={setActiveTab}
          >
            {t('advanced.tab.telemetryInspector')}
          </TabButton>
          <TabButton
            id="chromium"
            activeTab={activeTab}
            setActiveTab={setActiveTab}
          >
            {t('advanced.tab.chromium')}
          </TabButton>
        </SettingsTabBar>
      </div>

      {activeTab === 'dashboard' && (
        <div className="flex flex-col flex-1 min-h-0 px-4 pt-3 pb-4 gap-3">
          <p className="flex-none text-sm text-slate-400">
            {t('advanced.dashboard.description')}
          </p>

          <div className="flex flex-col flex-1 min-h-0 rounded border border-settings-boundary overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 bg-slate-700/60 border-b border-settings-boundary">
              <span className="text-xs text-slate-400 font-mono">
                dashboard.json
              </span>
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={handleImport}
                  className="settings-button"
                >
                  <UploadSimpleIcon size={13} />
                  {t('common:action.import')}
                </button>
                <button
                  type="button"
                  onClick={handleExport}
                  className="settings-button"
                >
                  <DownloadSimpleIcon size={13} />
                  {t('common:action.export')}
                </button>
                <div className="w-px bg-settings-control mx-1" />
                <button
                  type="button"
                  onClick={handleSave}
                  className="settings-button"
                >
                  {t('common:action.save')}
                </button>
              </div>
            </div>
            <textarea
              aria-label={t('advanced.dashboard.ariaLabel')}
              aria-invalid={isInvalidJson(error)}
              aria-describedby={error ? 'dashboard-json-error' : undefined}
              className="settings-field flex-1 w-full resize-none font-mono"
              value={dashboardInput}
              onChange={onInputUpdated}
              placeholder={t('advanced.dashboard.placeholder')}
            />
          </div>

          {error && (
            <p
              id="dashboard-json-error"
              role="alert"
              className="text-sm text-red-300"
            >
              {t(error)}
            </p>
          )}
          <div className="flex-none flex flex-wrap items-center gap-3 border-t border-slate-700/50 pt-3">
            <span className="text-xs text-slate-500 uppercase tracking-wide">
              {t('advanced.logs.title')}
            </span>
            <button
              type="button"
              onClick={() => bridge.openLogFolder()}
              className="settings-button"
            >
              <FolderOpenIcon size={13} />
              {t('advanced.openLogFolder')}
            </button>
            <button
              type="button"
              onClick={() => bridge.exportLogFile()}
              className="settings-button"
            >
              <FileTextIcon size={13} />
              {t('advanced.exportLogFile')}
            </button>
          </div>

          <div className="flex-none flex flex-wrap items-center gap-3 border-t border-slate-700/50 pt-3">
            <span className="text-xs text-slate-500 uppercase tracking-wide">
              {t('common:action.reset')}
            </span>
            <button
              type="button"
              onClick={() => setResetScope('configs')}
              disabled={pending}
              className="settings-button-danger"
            >
              {t('advanced.reset.configsOnly')}
            </button>
            <button
              type="button"
              onClick={() => setResetScope('all')}
              disabled={pending}
              className="settings-button-danger"
            >
              {t('advanced.reset.everything')}
            </button>
          </div>
        </div>
      )}

      {activeTab === 'telemetry' && (
        <div className="flex-1 overflow-y-auto min-h-0 px-4 pt-3 pb-4">
          <TelemetryInspectorSettings embedded />
        </div>
      )}

      {activeTab === 'chromium' && (
        <div className="flex-1 min-h-0 pt-3">
          <ChromiumFlagsSettings />
        </div>
      )}
      <ConfirmDialog
        isOpen={resetScope !== null}
        title={
          resetScope === 'all'
            ? t('advanced.resetAll.title')
            : t('advanced.resetConfigs.title')
        }
        message={
          resetScope === 'all'
            ? t('advanced.resetAll.message')
            : t('advanced.resetConfigs.message')
        }
        confirmText={
          resetScope === 'all'
            ? t('advanced.resetAll.confirm')
            : t('advanced.resetConfigs.confirm')
        }
        onConfirm={() => void handleReset()}
        onCancel={() => setResetScope(null)}
      />
    </div>
  );
};
