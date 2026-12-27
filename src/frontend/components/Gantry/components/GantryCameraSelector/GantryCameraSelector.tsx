import { memo } from 'react';
import type { CameraGroup } from '@irdashies/types';
import { useT } from '@irdashies/i18n';

export type CameraSelectorGroup = Pick<CameraGroup, 'GroupNum' | 'GroupName'>;

export interface GantryCameraSelectorProps {
  /** The session's camera groups, in session order. */
  groups: readonly CameraSelectorGroup[];
  /** The sim's active group, or null/undefined when it is not known. */
  activeGroupNum: number | null | undefined;
  /** Which edge of the window the column sits on. */
  side: 'left' | 'right';
  onSelect: (groupNum: number) => void;
}

export const GantryCameraSelector = memo(
  ({ groups, activeGroupNum, side, onSelect }: GantryCameraSelectorProps) => {
    const t = useT('widgets/gantry');
    // The selected rule sits on the edge facing the content.
    const ruleClasses = side === 'right' ? 'border-l-2' : 'border-r-2';

    return (
      <aside
        aria-label={t('camera.ariaLabel')}
        className={[
          'flex w-40 shrink-0 flex-col overflow-hidden border-slate-700 bg-slate-900',
          side === 'right' ? 'border-l' : 'border-r',
        ].join(' ')}
      >
        <div className="shrink-0 px-3 pt-3 pb-1.5 text-xs font-semibold tracking-[0.06em] text-slate-300 uppercase">
          {t('camera.title')}
        </div>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pb-2">
          {groups.map((group) => {
            const selected = group.GroupNum === activeGroupNum;
            return (
              <button
                key={group.GroupNum}
                type="button"
                aria-pressed={selected}
                onClick={() => onSelect(group.GroupNum)}
                className={[
                  'flex min-h-9 w-full shrink-0 items-center px-3 py-1.5 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-400',
                  ruleClasses,
                  selected
                    ? 'border-accent-400 bg-accent-400/10 text-accent-200'
                    : 'border-transparent text-slate-300 hover:bg-slate-800 hover:text-slate-200',
                ].join(' ')}
              >
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  {group.GroupName}
                </span>
              </button>
            );
          })}
        </div>
      </aside>
    );
  }
);
GantryCameraSelector.displayName = 'GantryCameraSelector';
