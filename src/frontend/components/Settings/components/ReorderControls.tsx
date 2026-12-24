import { useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowUpIcon,
} from '@phosphor-icons/react';
import { useT } from '@irdashies/i18n';

interface ReorderControlsProps {
  label: string;
  position: number;
  total: number;
  orientation?: 'vertical' | 'horizontal';
  compact?: boolean;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
}

/** A single-pointer and keyboard alternative to the existing drag handle. */
export const ReorderControls = ({
  label,
  position,
  total,
  orientation = 'vertical',
  compact = false,
  onMoveUp,
  onMoveDown,
}: ReorderControlsProps) => {
  const t = useT('settings');
  const upRef = useRef<HTMLButtonElement>(null);
  const downRef = useRef<HTMLButtonElement>(null);
  const moved = useRef<'up' | 'down' | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [backward, forward, BackwardIcon, ForwardIcon] =
    orientation === 'horizontal'
      ? (['Left', 'Right', ArrowLeftIcon, ArrowRightIcon] as const)
      : (['Up', 'Down', ArrowUpIcon, ArrowDownIcon] as const);

  useLayoutEffect(() => {
    // Reinserted rows may lose focus even before reaching a boundary.
    const direction = moved.current;
    moved.current = null;
    if (direction === 'up') (onMoveUp ? upRef : downRef).current?.focus();
    if (direction === 'down') (onMoveDown ? downRef : upRef).current?.focus();
  }, [onMoveUp, onMoveDown]);

  return (
    <div className="relative flex shrink-0 items-center gap-1">
      <button
        ref={upRef}
        type="button"
        aria-label={t(`reorder.move${backward}.ariaLabel`, { label })}
        title={t(`reorder.move${backward}`)}
        disabled={!onMoveUp}
        onClick={() => {
          moved.current = 'up';
          onMoveUp?.();
          setAnnouncement(
            t(`reorder.moved${backward}`, {
              label,
              position: position - 1,
              total,
            })
          );
        }}
        className={`inline-flex ${compact ? 'size-7' : 'h-9 w-9'} items-center justify-center rounded-md text-slate-400 hover:bg-settings-hover hover:text-slate-200 disabled:cursor-not-allowed disabled:opacity-40`}
      >
        <BackwardIcon size={16} aria-hidden="true" />
      </button>
      <button
        ref={downRef}
        type="button"
        aria-label={t(`reorder.move${forward}.ariaLabel`, { label })}
        title={t(`reorder.move${forward}`)}
        disabled={!onMoveDown}
        onClick={() => {
          moved.current = 'down';
          onMoveDown?.();
          setAnnouncement(
            t(`reorder.moved${forward}`, {
              label,
              position: position + 1,
              total,
            })
          );
        }}
        className={`inline-flex ${compact ? 'size-7' : 'h-9 w-9'} items-center justify-center rounded-md text-slate-400 hover:bg-settings-hover hover:text-slate-200 disabled:cursor-not-allowed disabled:opacity-40`}
      >
        <ForwardIcon size={16} aria-hidden="true" />
      </button>
      <span role="status" className="sr-only">
        {announcement}
      </span>
    </div>
  );
};
