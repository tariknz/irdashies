import { useT } from '@irdashies/i18n';
import { memo } from 'react';
import { formatTimecode } from '@irdashies/types';
import { useReplayTimecodeSnapshot } from '@irdashies/context';

interface GantryProgramBarProps {
  onBackToProgram: () => void;
  onStayHere: () => void;
  onResumeAtCut: () => void;
  sessionTime: number;
  cutawaySessionTime: number | null;
  liveSessionTime: number;
  isCutAway: boolean;
}

const controlClass =
  'inline-flex h-6 shrink-0 items-center gap-1.5 rounded border px-2.5 text-xs font-semibold text-white';
const buttonClass =
  controlClass +
  ' border-zinc-600 bg-zinc-900 transition-colors hover:bg-zinc-800';

export const GantryProgramBar = memo(
  ({
    onBackToProgram,
    onStayHere,
    onResumeAtCut,
    sessionTime,
    cutawaySessionTime,
    liveSessionTime,
    isCutAway,
  }: GantryProgramBarProps) => {
    const t = useT('widgets/gantry');
    const liveDot = (
      <span
        aria-hidden="true"
        className="size-2 rounded-full bg-red-500 motion-safe:animate-pulse"
      />
    );
    return (
      <div
        role="status"
        className="settings-shell flex shrink-0 items-center gap-2 overflow-x-auto whitespace-nowrap border-b border-zinc-700 bg-zinc-950 px-3 py-1.5 text-sm text-zinc-200 tabular-nums"
      >
        {isCutAway ? (
          <>
            <button
              type="button"
              onClick={onBackToProgram}
              className={buttonClass}
            >
              {liveDot}
              {t('program.goLive')}
            </button>
            <span>
              {t('program.liveTime', { time: formatTimecode(liveSessionTime) })}
            </span>
            <span>
              {t('program.currentTime', { time: formatTimecode(sessionTime) })}
            </span>
            <button type="button" onClick={onStayHere} className={buttonClass}>
              {t('program.stay')}
            </button>
            <span>
              {t('program.cutawayTime', {
                time:
                  cutawaySessionTime === null
                    ? ''
                    : formatTimecode(cutawaySessionTime),
              })}
            </span>
            <button
              type="button"
              onClick={onResumeAtCut}
              className={buttonClass}
            >
              {t('program.resume')}
            </button>
          </>
        ) : (
          <span className={controlClass + ' border-transparent'}>
            {liveDot}
            {t('program.live')}
          </span>
        )}
      </div>
    );
  }
);
GantryProgramBar.displayName = 'GantryProgramBar';

export const GantryProgramBarContainer = () => {
  const snap = useReplayTimecodeSnapshot();

  if (!snap.active) return null;

  const { cutId } = snap.program;
  const handleBackToProgram = () => {
    if (cutId !== null) void window.replayDirectorBridge?.backToProgram(cutId);
  };
  const handleStayHere = () => {
    if (cutId !== null) void window.replayDirectorBridge?.stayHere(cutId);
  };
  const handleResumeAtCut = () => {
    if (cutId !== null) void window.replayDirectorBridge?.resumeAtCut(cutId);
  };

  return (
    <GantryProgramBar
      onBackToProgram={handleBackToProgram}
      onStayHere={handleStayHere}
      onResumeAtCut={handleResumeAtCut}
      sessionTime={snap.sessionTime}
      cutawaySessionTime={snap.program.cutawaySessionTime}
      liveSessionTime={snap.program.sessionTime}
      isCutAway={snap.program.state === 'cutAway'}
    />
  );
};
