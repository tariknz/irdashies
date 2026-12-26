import { useCallback, useEffect, useRef, useState } from 'react';
import type { CurrentTrackPitLaneInfo, PitLaneBridge } from '@irdashies/types';
import { useT } from '@irdashies/i18n';
import { SettingsSection } from './SettingSection';
import { ConfirmDialog } from './ConfirmDialog';

interface PitLaneCalibrationSettingsProps {
  bridge?: PitLaneBridge;
}

export const PitLaneCalibrationSettings = ({
  bridge = window.pitLaneBridge,
}: PitLaneCalibrationSettingsProps) => {
  const t = useT('widgets/pitlanehelper');
  const [track, setTrack] = useState<CurrentTrackPitLaneInfo | null>(null);
  const [confirmTrack, setConfirmTrack] =
    useState<CurrentTrackPitLaneInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [pendingAction, setPendingAction] = useState<
    'reset' | 'open' | 'reload' | null
  >(null);
  const busy = pendingAction !== null;
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [readError, setReadError] = useState('');
  const currentTrackId = useRef<string | null>(null);
  const feedbackTrackId = useRef<string | null>(null);
  const applyTrackInfo = useCallback(
    (current: CurrentTrackPitLaneInfo | null) => {
      const nextId = current?.trackId ?? null;
      currentTrackId.current = nextId;
      if (feedbackTrackId.current && feedbackTrackId.current !== nextId) {
        setMessage('');
        setError('');
        feedbackTrackId.current = null;
      }
      setTrack(current);
      setLoading(false);
      setReadError('');
    },
    []
  );

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const current = (await bridge?.getCurrentTrackPitLaneInfo()) ?? null;
        if (active) {
          applyTrackInfo(current);
        }
      } catch {
        if (active) {
          setTrack(null);
          setLoading(false);
          setReadError(t('settings.calibration.couldNotReadTrack'));
        }
      }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 2000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [bridge, applyTrackInfo, t]);

  const reset = async () => {
    if (!bridge || !confirmTrack || busy) return;
    const selected = confirmTrack;
    setConfirmTrack(null);
    setPendingAction('reset');
    setMessage('');
    setError('');
    feedbackTrackId.current = selected.trackId;
    try {
      await bridge.resetPitLaneData(selected.trackId);
      setTrack((current) =>
        current?.trackId === selected.trackId
          ? { ...current, hasCalibration: false }
          : current
      );
      if (currentTrackId.current === selected.trackId) {
        feedbackTrackId.current = selected.trackId;
        setMessage(
          t('settings.calibration.resetDone', { track: selected.trackName })
        );
      }
      try {
        applyTrackInfo(await bridge.getCurrentTrackPitLaneInfo());
      } catch {
        setReadError(t('settings.calibration.resetDoneNoStatus'));
      }
    } catch {
      if (currentTrackId.current === selected.trackId) {
        feedbackTrackId.current = selected.trackId;
        setError(t('settings.calibration.resetFailed'));
      }
    } finally {
      setPendingAction(null);
    }
  };

  const editFile = async (action: 'open' | 'reload') => {
    const execute =
      action === 'open'
        ? bridge?.openPitLaneDataFile
        : bridge?.reloadPitLaneDataFile;
    if (!execute || busy) return;
    setPendingAction(action);
    setMessage('');
    setError('');
    feedbackTrackId.current = null;
    try {
      await execute();
      if (action === 'reload') {
        setTrack((current) =>
          current ? { ...current, learningPaused: false } : current
        );
        setMessage(t('settings.calibration.reloaded'));
        try {
          applyTrackInfo((await bridge?.getCurrentTrackPitLaneInfo()) ?? null);
        } catch {
          setReadError(t('settings.calibration.reloadedNoStatus'));
        }
      } else {
        setTrack((current) =>
          current ? { ...current, learningPaused: true } : current
        );
        setMessage(t('settings.calibration.opened'));
      }
    } catch {
      setError(
        action === 'open'
          ? t('settings.calibration.openFailed')
          : t('settings.calibration.reloadFailed')
      );
    } finally {
      setPendingAction(null);
    }
  };

  const explanation = loading
    ? t('settings.calibration.checkingTrack')
    : !track
      ? t('settings.calibration.notConnected')
      : track.learningPaused
        ? t('settings.calibration.learningPaused')
        : !track.hasCalibration
          ? t('settings.calibration.noCalibration')
          : t('settings.calibration.resetHint');

  return (
    <SettingsSection title={t('settings.calibration.title')}>
      <p className="text-sm text-slate-400">
        {t('settings.calibration.intro')}
      </p>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1 basis-52">
          <h4 className="text-md font-medium text-slate-300">
            {track?.trackName ?? t('settings.calibration.trackUnavailable')}
          </h4>
          <p className="mt-1 text-sm text-slate-500">{explanation}</p>
        </div>
        <button
          type="button"
          disabled={
            loading || busy || !track?.hasCalibration || track.learningPaused
          }
          onClick={() => setConfirmTrack(track)}
          className="settings-button shrink-0"
        >
          {pendingAction === 'reset'
            ? t('settings.calibration.resetting')
            : t('settings.calibration.reset')}
        </button>
      </div>
      {(bridge?.openPitLaneDataFile || bridge?.reloadPitLaneDataFile) && (
        <div className="mt-4 border-t border-slate-700/50 pt-4">
          <h4 className="text-md font-medium text-slate-300">
            {t('settings.calibration.file.title')}
          </h4>
          <p className="mt-1 text-sm text-slate-500">
            {t('settings.calibration.file.description')}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {bridge.openPitLaneDataFile && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void editFile('open')}
                className="settings-button"
              >
                {pendingAction === 'open'
                  ? t('settings.calibration.file.opening')
                  : t('settings.calibration.file.open')}
              </button>
            )}
            {bridge.reloadPitLaneDataFile && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void editFile('reload')}
                className="settings-button"
              >
                {pendingAction === 'reload'
                  ? t('settings.calibration.file.reloading')
                  : t('settings.calibration.file.reload')}
              </button>
            )}
          </div>
        </div>
      )}
      {message && (
        <p role="status" className="mt-3 text-sm text-emerald-400">
          {message}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-3 text-sm text-red-400">
          {error}
        </p>
      )}
      {readError && !error && (
        <p role="alert" className="mt-3 text-sm text-red-400">
          {readError}
        </p>
      )}
      <ConfirmDialog
        isOpen={confirmTrack !== null}
        title={t('settings.calibration.confirmReset.title')}
        message={
          confirmTrack
            ? t('settings.calibration.confirmReset.message', {
                track: confirmTrack.trackName,
              })
            : t('settings.calibration.confirmReset.messageThisTrack')
        }
        confirmText={t('settings.calibration.reset')}
        onConfirm={() => void reset()}
        onCancel={() => setConfirmTrack(null)}
      />
    </SettingsSection>
  );
};
