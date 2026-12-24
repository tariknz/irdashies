import { useEffect, useRef } from 'react';
import { XIcon } from '@phosphor-icons/react';
import type { ReleaseNotesPanelState } from './ReleaseNotesPanel';
import { ReleaseNotesPanel } from './ReleaseNotesPanel';
import { useT } from '@irdashies/i18n';

export interface ReleaseNotesDialogProps {
  version: string;
  state: ReleaseNotesPanelState;
  onClose: () => void;
  onRetry?: () => void;
}

export const ReleaseNotesDialog = ({
  version,
  state,
  onClose,
  onRetry,
}: ReleaseNotesDialogProps) => {
  const t = useT('settings');
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const previous = document.activeElement;
    const element = dialog.current;
    element?.showModal();
    return () => {
      element?.close();
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, []);
  // Native modal dialog supplies keyboard focus trapping and inert background.
  return (
    <dialog
      ref={dialog}
      aria-labelledby="release-notes-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      className="m-auto [-webkit-app-region:no-drag] w-[min(48rem,90vw)] max-h-[85vh] rounded-lg border border-settings-boundary bg-slate-800 p-0 text-white shadow-xl backdrop:bg-black/60"
    >
      <div className="flex items-center justify-between gap-4 border-b border-settings-boundary px-6 py-4">
        <h2 id="release-notes-title" className="text-xl font-bold">
          {t('releaseNotes.dialog.title', { version })}
        </h2>
        <button
          autoFocus
          onClick={onClose}
          aria-label={t('releaseNotes.dialog.close.ariaLabel')}
          className="rounded p-1 text-slate-300 hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-accent-300"
        >
          <XIcon size={24} />
        </button>
      </div>
      <div className="max-h-[60vh] overflow-y-auto p-6">
        <ReleaseNotesPanel version={version} state={state} onRetry={onRetry} />
      </div>
      <div className="flex justify-end border-t border-settings-boundary px-6 py-4">
        <button
          onClick={onClose}
          className="rounded bg-settings-control px-4 py-2 hover:bg-settings-hover"
        >
          {t('common:action.done')}
        </button>
      </div>
    </dialog>
  );
};
