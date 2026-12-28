import { useT } from '@irdashies/i18n';
import { memo, useState } from 'react';
import { FilmStrip, Info, Spinner, X } from '@phosphor-icons/react';
import {
  useReplayContextSnapshot,
  useActiveSimulator,
  useReplayRebuildSnapshot,
  useSessionList,
  trackStateSelectors,
  useTrackStateSelector,
} from '@irdashies/context';

import { ConfirmDialog } from '../../../Settings/components/ConfirmDialog';
import type { ActiveSimulator } from '@irdashies/types';

export type GantryReplayBannerProvenance =
  'archived' | 'localNotArchived' | 'foreign' | 'reconstructed';

interface GantryReplayBannerProps {
  simulator: ActiveSimulator | null;
  provenance: GantryReplayBannerProvenance;
  onDismiss: () => void;
}

const MESSAGES: Record<GantryReplayBannerProvenance, string> = {
  archived: 'replayBanner.archived',
  localNotArchived: 'replayBanner.notRecorded',
  foreign: 'replayBanner.otherComputer',
  reconstructed: 'replayBanner.reconstructed',
};

export const GantryReplayBanner = memo(
  ({ simulator, provenance, onDismiss }: GantryReplayBannerProps) => {
    const t = useT('widgets/gantry');
    const { version, hasBothCaptures } = useReplayContextSnapshot();
    const [failureVersion, setFailureVersion] = useState<number | null>(null);
    const [startingVersion, setStartingVersion] = useState<number | null>(null);
    const [confirming, setConfirming] = useState(false);
    const Icon = provenance === 'archived' ? FilmStrip : Info;
    const canRebuild = simulator === 'iracing';
    const rebuildSnapshot = useReplayRebuildSnapshot();
    const sessions = useSessionList();
    const currentSessionNum = useTrackStateSelector(
      trackStateSelectors.sessionNum
    );
    const listedSessionNums =
      sessions
        ?.map((session) => session.SessionNum)
        .filter(
          (sessionNum) => Number.isInteger(sessionNum) && sessionNum >= 0
        ) ?? [];
    const rebuildSessionNums = listedSessionNums.length
      ? [...new Set(listedSessionNums)].sort((a, b) => a - b)
      : typeof currentSessionNum === 'number' &&
          Number.isInteger(currentSessionNum) &&
          currentSessionNum >= 0
        ? [currentSessionNum]
        : [];
    const rebuildStatus = canRebuild
      ? rebuildSnapshot.status
      : { kind: 'idle' as const };
    const isRunning =
      rebuildStatus.kind === 'sweeping' ||
      rebuildStatus.kind === 'preparing' ||
      rebuildStatus.kind === 'writing';
    const isInterrupted = rebuildStatus.kind === 'interrupted';
    const retry = isInterrupted && rebuildStatus.retry;
    const requestFailed = t('replayBanner.requestFailed');
    const message =
      canRebuild && failureVersion === rebuildSnapshot.version
        ? requestFailed
        : retry
          ? t('replayBanner.saveFailed')
          : isRunning
            ? t('replayBanner.scanning')
            : isInterrupted
              ? t('replayBanner.paused')
              : t(MESSAGES[provenance]);

    const run = async (action: () => Promise<void> | undefined) => {
      setFailureVersion(null);
      try {
        const request = action();
        if (!request) throw new Error('Unavailable');
        await request;
      } catch {
        setStartingVersion(null);
        setFailureVersion(rebuildSnapshot.version);
      }
    };
    const handleRebuild = () => {
      setConfirming(false);
      setStartingVersion(rebuildSnapshot.version);
      return run(() => window.replayRebuildBridge?.start(rebuildSessionNums));
    };
    const handleResume = () => run(() => window.replayRebuildBridge?.resume());
    const handleCancel = () => run(() => window.replayRebuildBridge?.cancel());
    const handleFinishScan = () =>
      run(() => window.replayRebuildBridge?.finishScan());

    const progressText = (() => {
      if (rebuildStatus.kind === 'preparing')
        return t('replayBanner.preparing');
      if (rebuildStatus.kind === 'sweeping')
        return t('replayBanner.progress', {
          sessionIndex: rebuildStatus.sessionIndex + 1,
          totalSessions: rebuildStatus.totalSessions,
        });
      if (rebuildStatus.kind === 'writing') return t('replayBanner.writing');
      return null;
    })();

    return (
      <div
        role="status"
        tabIndex={-1}
        data-dialog-focus-fallback
        className="settings-shell flex flex-col gap-1 px-4 py-1.5 bg-slate-800 border-b border-slate-700 text-sm text-slate-300 shrink-0"
      >
        <div className="flex items-center gap-2">
          <Icon size={16} className="text-amber-400 shrink-0" />
          <span className="flex-1 min-w-0">{message}</span>
          {canRebuild && hasBothCaptures && !isRunning && !isInterrupted && (
            <div
              role="group"
              aria-label={t('replayBanner.source')}
              className="inline-flex shrink-0 rounded-md border border-slate-600 p-0.5"
            >
              {(['archived', 'reconstructed'] as const).map((source) => (
                <button
                  key={source}
                  type="button"
                  aria-pressed={provenance === source}
                  className="rounded px-2 py-0.5 text-xs font-medium text-slate-300 hover:bg-slate-700 aria-pressed:bg-slate-600 aria-pressed:text-white"
                  onClick={() => {
                    if (provenance !== source)
                      void run(() =>
                        window.replayRebuildBridge?.selectCapture(
                          version,
                          source === 'reconstructed'
                        )
                      );
                  }}
                >
                  {t(
                    source === 'archived'
                      ? 'replayBanner.original'
                      : 'replayBanner.rebuilt'
                  )}
                </button>
              ))}
            </div>
          )}
          {canRebuild &&
            !isRunning &&
            !isInterrupted &&
            rebuildSessionNums.length > 0 && (
              <>
                <button
                  type="button"
                  disabled={startingVersion === rebuildSnapshot.version}
                  onClick={() => setConfirming(true)}
                  className="shrink-0 rounded px-2 py-0.5 text-xs font-medium bg-amber-600/20 text-amber-300 hover:bg-amber-600/40 transition-colors"
                >
                  {t('replayBanner.rebuild')}
                </button>
                <ConfirmDialog
                  variant="warning"
                  focusCancel
                  isOpen={confirming}
                  title={t('replayBanner.confirm.title')}
                  message={t('replayBanner.confirm.message')}
                  confirmText={t('replayBanner.confirm.overwrite')}
                  onCancel={() => setConfirming(false)}
                  onConfirm={handleRebuild}
                />
              </>
            )}
          {canRebuild && isInterrupted && (
            <button
              type="button"
              onClick={handleResume}
              className="shrink-0 rounded px-2 py-0.5 text-xs font-medium bg-amber-600/20 text-amber-300 hover:bg-amber-600/40 transition-colors"
            >
              {retry ? t('replayBanner.retry') : t('replayBanner.resume')}
            </button>
          )}
          {canRebuild &&
            isRunning &&
            rebuildStatus.kind === 'sweeping' &&
            rebuildStatus.canFinishScan && (
              <button
                type="button"
                onClick={handleFinishScan}
                className="shrink-0 rounded px-2 py-0.5 text-xs font-medium bg-amber-600/20 text-amber-300 hover:bg-amber-600/40 transition-colors"
              >
                {t('replayBanner.finish')}
              </button>
            )}
          {canRebuild &&
            (rebuildStatus.kind === 'sweeping' || isInterrupted) && (
              <button
                type="button"
                onClick={handleCancel}
                className="shrink-0 rounded px-2 py-0.5 text-xs font-medium bg-slate-600/40 text-slate-300 hover:bg-slate-600/60 transition-colors"
              >
                {t('common:action.cancel')}
              </button>
            )}
          {!hasBothCaptures && !isRunning && !isInterrupted && (
            <button
              type="button"
              aria-label={t('replayBanner.dismiss.ariaLabel')}
              onClick={onDismiss}
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-slate-400 transition-colors hover:bg-slate-700 hover:text-slate-200"
            >
              <X size={14} />
            </button>
          )}
        </div>
        {isRunning && progressText && (
          <div className="flex items-center gap-1.5 text-xs text-slate-400 pl-5">
            <Spinner size={12} className="animate-spin" />
            <span>{progressText}</span>
          </div>
        )}
      </div>
    );
  }
);
GantryReplayBanner.displayName = 'GantryReplayBanner';

/**
 * Shows the banner while a replay file is loaded. Dismissing hides it until
 * the replay context changes, which happens when the next replay loads.
 */
export const GantryReplayNotice = () => {
  const simulator = useActiveSimulator();
  const { mode, provenance, version } = useReplayContextSnapshot();
  const { status } = useReplayRebuildSnapshot();
  const [dismissedVersion, setDismissedVersion] = useState<number | null>(null);
  if (mode !== 'replayFile' || provenance === 'none') return null;
  if (
    dismissedVersion === version &&
    (simulator !== 'iracing' ||
      status.kind === 'idle' ||
      status.kind === 'done')
  )
    return null;
  return (
    <GantryReplayBanner
      key={version}
      simulator={simulator}
      provenance={provenance}
      onDismiss={() => setDismissedVersion(version)}
    />
  );
};
