import { useEffect, useRef, useState } from 'react';
import {
  ArrowCounterClockwiseIcon,
  ArrowClockwiseIcon,
  DotsSixIcon,
  PauseIcon,
  PlayIcon,
  SkipBackIcon,
} from '@phosphor-icons/react';
import {
  TAPE_REPLAY_SPEEDS,
  type TapeReplayBridge,
  type TapeReplayCommand,
  type TapeReplayStatus,
} from '@irdashies/types';
import { useT } from '@irdashies/i18n';

function timestamp(seconds: number): string {
  const total = Math.floor(Math.max(0, seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

interface TapeReplayControlsProps {
  status: TapeReplayStatus;
  onCommand: (command: TapeReplayCommand) => void;
  busy?: boolean;
  error?: string;
}

export function TapeReplayControls({
  status,
  onCommand,
  busy = false,
  error,
}: TapeReplayControlsProps) {
  const t = useT('settings');
  const [draft, setDraft] = useState<number | null>(null);
  const position = draft ?? status.position;
  const seek = (seconds: number) => {
    onCommand({
      type: 'seek',
      seconds: Math.min(status.duration, Math.max(0, seconds)),
    });
  };
  const commitSeek = () => {
    if (draft === null) return;
    seek(draft);
    setDraft(null);
  };
  const buttonClass = 'settings-button h-7 min-h-7 gap-1.5 px-2 py-1';

  return (
    <section
      aria-label={t('tapeReplay.telemetryReplayControls.ariaLabel')}
      className="settings-shell rounded-lg border border-slate-700 bg-slate-950 px-4 py-2 text-slate-200"
    >
      <header className="flex cursor-move items-center justify-between gap-3 text-xs text-slate-400 [-webkit-app-region:drag]">
        <span className="flex shrink-0 items-center gap-2 font-medium text-slate-200">
          <DotsSixIcon size={16} className="text-slate-400" />{' '}
          {t('tapeReplay.telemetryReplay')}
        </span>
        <span
          role={error ? 'alert' : undefined}
          className={error ? 'text-red-300' : undefined}
        >
          {error ??
            (status.ended
              ? t('tapeReplay.status.endOfTape')
              : status.paused
                ? t('tapeReplay.paused')
                : t('tapeReplay.playing'))}
        </span>
      </header>
      <div className="mt-2 flex items-center gap-3">
        <span className="w-12 text-right text-sm tabular-nums">
          {timestamp(position)}
        </span>
        <input
          aria-label={t('tapeReplay.replayPosition.ariaLabel')}
          aria-valuetext={t('tapeReplay.replayPosition.valueText', {
            position: timestamp(position),
            duration: timestamp(status.duration),
          })}
          type="range"
          min={0}
          max={status.duration}
          step={0.1}
          value={position}
          disabled={busy || status.duration <= 0}
          onChange={(event) => setDraft(Number(event.target.value))}
          onPointerUp={commitSeek}
          onKeyUp={commitSeek}
          onBlur={commitSeek}
          className="h-5 min-w-0 flex-1 cursor-pointer disabled:cursor-not-allowed disabled:opacity-45"
        />
        <span className="w-12 text-sm text-slate-400 tabular-nums">
          {timestamp(status.duration)}
        </span>
      </div>
      <div className="mt-3 flex items-center justify-center gap-2">
        <button
          aria-label={t('tapeReplay.restartReplay.ariaLabel')}
          title={t('tapeReplay.restartReplay.ariaLabel')}
          className={buttonClass}
          disabled={busy}
          onClick={() => seek(0)}
        >
          <SkipBackIcon size={16} weight="fill" />
        </button>
        <button
          aria-label={t('tapeReplay.rewind10Seconds.ariaLabel')}
          title={t('tapeReplay.rewind10Seconds.ariaLabel')}
          className={buttonClass}
          disabled={busy}
          onClick={() => seek(status.position - 10)}
        >
          <ArrowCounterClockwiseIcon size={16} />
          <span className="text-xs">{t('tapeReplay.tenSeconds.short')}</span>
        </button>
        <button
          aria-label={
            status.paused || status.ended
              ? t('tapeReplay.play.ariaLabel')
              : t('tapeReplay.pause.ariaLabel')
          }
          className="settings-button-primary h-7 min-h-7 px-2 py-1"
          disabled={busy}
          onClick={() =>
            onCommand({
              type: 'pause',
              paused: !status.paused && !status.ended,
            })
          }
        >
          {status.paused || status.ended ? (
            <PlayIcon size={16} weight="fill" />
          ) : (
            <PauseIcon size={16} weight="fill" />
          )}
        </button>
        <button
          aria-label={t('tapeReplay.fastForward10Seconds.ariaLabel')}
          title={t('tapeReplay.fastForward10Seconds.ariaLabel')}
          className={buttonClass}
          disabled={busy}
          onClick={() => seek(status.position + 10)}
        >
          <span className="text-xs">{t('tapeReplay.tenSeconds.short')}</span>
          <ArrowClockwiseIcon size={16} />
        </button>
        <label className="ml-3 flex items-center gap-2 text-xs text-slate-400">
          {t('tapeReplay.speed')}
          <select
            aria-label={t('tapeReplay.playbackSpeed.ariaLabel')}
            value={status.speed}
            disabled={busy}
            onChange={(event) =>
              onCommand({ type: 'speed', speed: Number(event.target.value) })
            }
            className="settings-field h-7 min-h-7 py-1 text-xs"
          >
            {!TAPE_REPLAY_SPEEDS.some((speed) => speed === status.speed) && (
              <option value={status.speed}>{status.speed}x</option>
            )}
            {TAPE_REPLAY_SPEEDS.map((speed) => (
              <option key={speed} value={speed}>
                {speed}x
              </option>
            ))}
          </select>
        </label>
      </div>
    </section>
  );
}

/** Poll only the small transport status, at 5 Hz, while this window is mounted. */
export function TapeReplayOverlay({
  bridge = window.tapeReplayBridge,
}: {
  bridge?: TapeReplayBridge;
}) {
  const t = useT('settings');
  const [status, setStatus] = useState<TapeReplayStatus | null>(null);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const commandPending = useRef(false);
  const revision = useRef(0);

  useEffect(() => {
    if (!bridge) return;
    let active = true;
    let polling = false;
    const poll = async () => {
      if (polling || commandPending.current) return;
      polling = true;
      const version = revision.current;
      try {
        const next = await bridge.getStatus();
        if (active && version === revision.current) setStatus(next);
      } catch {
        if (active) setError(t('tapeReplay.readError'));
      } finally {
        polling = false;
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), 200);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [bridge, t]);

  const command = async (next: TapeReplayCommand) => {
    if (!bridge || commandPending.current) return;
    commandPending.current = true;
    revision.current++;
    setBusy(true);
    try {
      setStatus(await bridge.command(next));
      setError(undefined);
    } catch {
      setError(t('tapeReplay.updateError'));
    } finally {
      commandPending.current = false;
      setBusy(false);
    }
  };

  return status ? (
    <TapeReplayControls
      status={status}
      busy={busy}
      error={error}
      onCommand={(next) => void command(next)}
    />
  ) : (
    <div className="settings-shell rounded-lg border border-slate-700 bg-slate-950 p-4 text-sm text-slate-300">
      {error ?? t('tapeReplay.waiting')}
    </div>
  );
}
