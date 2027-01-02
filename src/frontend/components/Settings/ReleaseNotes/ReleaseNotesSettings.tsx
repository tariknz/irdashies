import { useEffect, useState } from 'react';
import { useReleaseNotesStatus } from './ReleaseNotesStatusContext';
import { ReleaseNotesPanel } from './ReleaseNotesPanel';
import { useReleaseNotes } from './useReleaseNotes';
import { ReleaseNotesVersions } from './ReleaseNotesVersions';
import { Trans } from 'react-i18next';
import { useT } from '@irdashies/i18n';

export const ReleaseNotesSettings = () => {
  const t = useT('settings');
  const {
    status,
    error,
    refresh: loadStatus,
    dismiss,
    setAutoShow,
  } = useReleaseNotesStatus();
  const [saving, setSaving] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const version = selected ?? status?.currentVersion ?? null;
  const { state, retry } = useReleaseNotes(version);
  const loadedVersion = state.status === 'ready' ? state.release.version : null;
  useEffect(() => {
    if (
      loadedVersion === version &&
      status &&
      version === status.currentVersion &&
      status.unreadVersion === version
    ) {
      void dismiss(version);
    }
  }, [loadedVersion, version, status, dismiss]);
  const toggle = async (enabled: boolean) => {
    setSaving(true);
    await setAutoShow(enabled);
    setSaving(false);
  };
  return (
    <div className="flex h-full min-h-0 flex-col">
      <h2 className="mb-5 shrink-0 border-b border-slate-700 pb-5 pt-1 text-xl font-semibold tracking-tight text-white">
        {t('releaseNotes.title')}
      </h2>
      {error && (
        <p role="alert" className="mb-4 text-amber-200">
          <Trans
            t={t}
            i18nKey="releaseNotes.preferencesError"
            components={{
              1: <button onClick={loadStatus} className="underline" />,
            }}
          />
        </p>
      )}
      {status ? (
        <>
          <label className="mb-6 flex shrink-0 items-center gap-3 text-slate-300">
            <input
              type="checkbox"
              checked={status.autoShow}
              disabled={saving}
              onChange={(event) => void toggle(event.target.checked)}
              className="size-4 accent-accent-500"
            />
            {t('releaseNotes.showAfterUpdates.title')}
          </label>
          {status.simulation && (
            <p className="mb-4 text-amber-200">
              {t('releaseNotes.simulationNotice')}
            </p>
          )}
          {version && (
            <div className="flex min-h-0 flex-1 gap-4 sm:gap-6">
              <ReleaseNotesVersions
                currentVersion={status.currentVersion}
                availableVersion={status.availableVersion}
                selectedVersion={version}
                onSelect={setSelected}
              />
              <div
                key={version}
                className="min-w-0 flex-1 overflow-y-auto pr-1"
                role="region"
                aria-label={t('releaseNotes.content.ariaLabel', { version })}
              >
                <ReleaseNotesPanel
                  version={version}
                  state={state}
                  onRetry={retry}
                />
              </div>
            </div>
          )}
        </>
      ) : (
        !error && <p role="status">{t('releaseNotes.loadingReleaseNotes')}</p>
      )}
    </div>
  );
};
