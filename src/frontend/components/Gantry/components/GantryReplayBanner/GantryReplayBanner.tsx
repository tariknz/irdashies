import { memo, useState } from 'react';
import { FilmStrip, Info, Spinner, X } from '@phosphor-icons/react';
import {
  useReplayContextSnapshot,
  useReplayRebuildSnapshot,
  useSessionList,
  trackStateSelectors,
  useTrackStateSelector,
} from '@irdashies/context';

export type GantryReplayBannerProvenance =
  'archived' | 'localNotArchived' | 'foreign' | 'reconstructed';

interface GantryReplayBannerProps {
  provenance: GantryReplayBannerProvenance;
  onDismiss: () => void;
}

const MESSAGES: Record<GantryReplayBannerProvenance, string> = {
  archived: 'Replay — showing events recorded on this PC during the session.',
  localNotArchived:
    "irDashies wasn't recording when this session ran, so there is no event log for this replay. Standings still follow the replay.",
  foreign:
    'This replay was recorded on another computer. Event history is only available for sessions irDashies recorded on this PC. Standings still follow the replay.',
  reconstructed:
    'Event log rebuilt from this replay. Incidents and lap history were reconstructed in a background scan.',
};

const REBUILD_PROVENANCES: GantryReplayBannerProvenance[] = [
  'archived',
  'localNotArchived',
  'foreign',
  'reconstructed',
];

export const GantryReplayBanner = memo(
  ({ provenance, onDismiss }: GantryReplayBannerProps) => {
    const [failureVersion, setFailureVersion] = useState<number | null>(null);
    const [startingVersion, setStartingVersion] = useState<number | null>(null);
    const Icon = provenance === 'archived' ? FilmStrip : Info;
    const canRebuild = REBUILD_PROVENANCES.includes(provenance);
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
    const rebuildStatus = rebuildSnapshot.status;
    const isRunning =
      rebuildStatus.kind === 'sweeping' ||
      rebuildStatus.kind === 'preparing' ||
      rebuildStatus.kind === 'writing';
    const isInterrupted = rebuildStatus.kind === 'interrupted';
    const retry = isInterrupted && rebuildStatus.retry;
    const requestFailed =
      'Couldn’t update the event log. Check that the replay has a valid event ID and the archive is writable.';
    const message =
      failureVersion === rebuildSnapshot.version
        ? requestFailed
        : retry
          ? 'Couldn’t save the event log. Retry to save the pending results.'
          : isRunning
            ? 'Rebuilding the event log. Incidents appear below as they are found.'
            : isInterrupted
              ? 'Rebuild paused. Resume to continue scanning.'
              : MESSAGES[provenance];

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
      setStartingVersion(rebuildSnapshot.version);
      return run(() => window.replayRebuildBridge?.start(rebuildSessionNums));
    };
    const handleResume = () => run(() => window.replayRebuildBridge?.resume());
    const handleCancel = () => run(() => window.replayRebuildBridge?.cancel());
    const handleFinishScan = () =>
      run(() => window.replayRebuildBridge?.finishScan());

    const progressText = (() => {
      if (rebuildStatus.kind === 'preparing') return 'Preparing…';
      if (rebuildStatus.kind === 'sweeping')
        return `Scanning session ${rebuildStatus.sessionIndex + 1}/${rebuildStatus.totalSessions}…`;
      if (rebuildStatus.kind === 'writing') return 'Writing results…';
      return null;
    })();

    return (
      <div
        role="status"
        className="settings-shell flex flex-col gap-1 px-4 py-1.5 bg-slate-800 border-b border-slate-700 text-sm text-slate-300 shrink-0"
      >
        <div className="flex items-center gap-2">
          <Icon size={16} className="text-amber-400 shrink-0" />
          <span className="flex-1 min-w-0">{message}</span>
          {canRebuild &&
            !isRunning &&
            !isInterrupted &&
            rebuildSessionNums.length > 0 && (
              <button
                type="button"
                disabled={startingVersion === rebuildSnapshot.version}
                onClick={handleRebuild}
                className="shrink-0 rounded px-2 py-0.5 text-xs font-medium bg-amber-600/20 text-amber-300 hover:bg-amber-600/40 transition-colors"
              >
                {provenance === 'archived'
                  ? 'Scan for missing events'
                  : provenance === 'reconstructed'
                    ? 'Re-scan event log'
                    : 'Rebuild event log'}
              </button>
            )}
          {canRebuild && isInterrupted && (
            <button
              type="button"
              onClick={handleResume}
              className="shrink-0 rounded px-2 py-0.5 text-xs font-medium bg-amber-600/20 text-amber-300 hover:bg-amber-600/40 transition-colors"
            >
              {retry ? 'Retry save' : 'Resume rebuild'}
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
                Finish scan
              </button>
            )}
          {canRebuild &&
            (rebuildStatus.kind === 'sweeping' ||
              (isInterrupted && retry !== 'cancel')) && (
              <button
                type="button"
                onClick={handleCancel}
                className="shrink-0 rounded px-2 py-0.5 text-xs font-medium bg-slate-600/40 text-slate-300 hover:bg-slate-600/60 transition-colors"
              >
                Cancel
              </button>
            )}
          {!isRunning && !isInterrupted && (
            <button
              type="button"
              aria-label="Dismiss replay message"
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
  const { mode, provenance, version } = useReplayContextSnapshot();
  const { status } = useReplayRebuildSnapshot();
  const [dismissedVersion, setDismissedVersion] = useState<number | null>(null);
  if (mode !== 'replayFile' || provenance === 'none') return null;
  if (
    dismissedVersion === version &&
    (status.kind === 'idle' || status.kind === 'done')
  )
    return null;
  return (
    <GantryReplayBanner
      provenance={provenance}
      onDismiss={() => setDismissedVersion(version)}
    />
  );
};
