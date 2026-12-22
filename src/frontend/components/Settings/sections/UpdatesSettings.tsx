import { useState } from 'react';
import { ArrowClockwiseIcon, DownloadSimpleIcon } from '@phosphor-icons/react';
import type { AppUpdateStatus } from '@irdashies/types';
import logger from '@irdashies/utils/logger';
import { useAppUpdateStatus } from '../AppUpdateStatusContext';
import { useT } from '@irdashies/i18n';

/** The translation key of the message, or an empty string for none. */
const getUpdateMessage = (status: AppUpdateStatus): string => {
  if (!status.canUpdate) return 'updates.unsupported';
  switch (status.phase) {
    case 'checking':
      return 'updates.phase.checking';
    case 'downloading':
      return 'updates.phase.downloading';
    case 'ready':
      return 'updates.phase.ready';
    case 'restarting':
      return 'updates.phase.restarting';
    case 'no-update':
      return status.newerVersionAvailable
        ? 'updates.latestNotAvailable'
        : 'updates.noUpdate';
    case 'error':
      return 'updates.downloadError';
    case 'restart-error':
      return 'updates.restartError';
  }
  return status.newerVersionAvailable ? 'updates.newerRelease' : '';
};

export const UpdatesSettings = () => {
  const t = useT('settings');
  const bridge = window.appUpdatesBridge;
  const status = useAppUpdateStatus();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = async (action: () => Promise<void>, failure: string) => {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (error) {
      logger.error('[Updates] Settings action failed', error);
      setError(failure);
    } finally {
      setBusy(false);
    }
  };

  const ready = status?.phase === 'ready' || status?.phase === 'restart-error';
  const updating =
    status?.phase === 'checking' ||
    status?.phase === 'downloading' ||
    status?.phase === 'restarting';
  const updateMessage = status && getUpdateMessage(status);
  return (
    <div className="h-full overflow-y-auto">
      <h2 className="mb-5 border-b border-slate-700 pb-5 pt-1 text-xl font-semibold tracking-tight text-white">
        {t('updates.title')}
      </h2>
      {bridge && status ? (
        <div className="flex flex-col gap-5">
          <dl className="grid max-w-lg grid-cols-2 gap-4">
            <div>
              <dt className="text-sm text-slate-300">
                {t('updates.installedVersion')}
              </dt>
              <dd className="mt-1 font-semibold text-white">
                {status.currentVersion}
              </dd>
            </div>
            <div>
              <dt className="text-sm text-slate-300">
                {t('updates.latestVersion')}
              </dt>
              <dd className="mt-1 font-semibold text-white">
                {status.latestVersion ??
                  (status.checkingLatest
                    ? t('updates.checking')
                    : t('updates.unavailable'))}
              </dd>
            </div>
          </dl>

          <div className="border-y border-slate-700/70 py-4">
            <label className="flex items-start gap-3 text-slate-200">
              <input
                type="checkbox"
                checked={status.canUpdate && status.autoUpdate}
                disabled={busy || !status.canUpdate}
                onChange={({ target: { checked } }) =>
                  void run(
                    () => bridge.setAutoUpdate(checked),
                    t('updates.automatic.saveError')
                  )
                }
                className="mt-0.5 size-4 accent-accent-500"
                aria-describedby="automatic-updates-description"
              />
              <span>{t('updates.automatic.title')}</span>
            </label>
            <p
              id="automatic-updates-description"
              className="ml-7 mt-1 text-sm text-slate-400"
            >
              {t('updates.automatic.description')}
            </p>
            {status.preferenceSaveFailed && (
              <p role="alert" className="ml-7 mt-1 text-sm text-amber-200">
                {t('updates.automatic.storageError')}
              </p>
            )}
          </div>

          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                className="settings-button"
                disabled={busy || status.checkingLatest}
                onClick={() =>
                  void run(bridge.checkLatest, t('updates.checkError'))
                }
              >
                <ArrowClockwiseIcon size={16} />
                {status.checkingLatest
                  ? t('updates.checkingForUpdates')
                  : t('updates.checkForUpdates')}
              </button>
              {status.canUpdate && (
                <button
                  type="button"
                  className="settings-button-primary"
                  disabled={busy || updating}
                  onClick={() =>
                    void run(
                      () => bridge.install(ready ? 'restart' : 'download'),
                      t('updates.startError')
                    )
                  }
                >
                  {ready ? (
                    <ArrowClockwiseIcon size={16} />
                  ) : (
                    <DownloadSimpleIcon size={16} />
                  )}
                  {ready
                    ? t('updates.restartAndInstall')
                    : status.newerVersionAvailable
                      ? t('updates.downloadUpdate')
                      : t('updates.checkAndDownload')}
                </button>
              )}
            </div>
            <p role="status" className="text-sm text-slate-300">
              {updateMessage && t(updateMessage)}
            </p>
            {(error || status.latestCheckFailed) && (
              <p role="alert" className="text-sm text-amber-200">
                {error || t('updates.latestVersionError')}
              </p>
            )}
          </div>
        </div>
      ) : (
        <p role="status" className="text-slate-300">
          {bridge ? t('updates.loading') : t('updates.desktopOnly')}
        </p>
      )}
    </div>
  );
};
