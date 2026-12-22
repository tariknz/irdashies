import { useId, useRef, useState } from 'react';
import {
  CaretDownIcon,
  CopyIcon,
  PlusIcon,
  TrashIcon,
} from '@phosphor-icons/react';
import type { DashboardWidget, WidgetId } from '@irdashies/types';
import { useWidgetInstances } from '../hooks/useWidgetInstances';
import { ConfirmDialog } from './ConfirmDialog';
import { SettingsPopover } from './SettingsPopover';

export interface WidgetInstanceManagerProps {
  widgetType: WidgetId;
  widgetId: string;
}

const iconButton =
  'rounded-md p-1.5 text-slate-300 hover:bg-slate-700 hover:text-white focus-visible:outline-accent-400 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent';

const InstanceLabel = ({
  widget,
  isPrimary,
  nameId,
  truncate = false,
}: {
  widget: DashboardWidget;
  isPrimary: boolean;
  nameId?: string;
  truncate?: boolean;
}) => (
  <>
    <span
      id={nameId}
      className={`min-w-0 flex-1 text-left ${truncate ? 'truncate' : 'wrap-anywhere'}`}
    >
      {isPrimary ? 'Default' : widget.id}
      {widget.placement === 'gantry' && ' (Gantry)'}
    </span>
    {widget.enabled && widget.placement !== 'gantry' && (
      <span
        role="img"
        title="Activated"
        aria-label="Activated"
        className="h-2 w-2 shrink-0 rounded-full bg-accent-500"
      />
    )}
  </>
);

export const WidgetInstanceManager = ({
  widgetType,
  widgetId,
}: WidgetInstanceManagerProps) => {
  const { instances, isPrimary, select, add, duplicate, remove } =
    useWidgetInstances(widgetType, widgetId);
  const [open, setOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const labelId = useId();
  const valueId = useId();
  const listId = useId();
  const current = instances.find((w) => w.id === widgetId);
  const isGantryOnly = current?.placement === 'gantry';

  return (
    <div className="flex min-w-0 items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2">
      <span
        id={labelId}
        className="flex-none text-sm font-medium text-slate-200"
      >
        Instance
      </span>
      <button
        ref={trigger}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-labelledby={`${labelId} ${valueId}`}
        onClick={() => setOpen((wasOpen) => !wasOpen)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setOpen(true);
          }
        }}
        className="settings-picker-trigger flex-1 cursor-pointer"
      >
        {current ? (
          <InstanceLabel
            widget={current}
            isPrimary={isPrimary}
            nameId={valueId}
            truncate
          />
        ) : (
          <span id={valueId} className="flex-1 truncate text-left">
            {isPrimary ? 'Default' : widgetId}
          </span>
        )}
        <CaretDownIcon size={12} className="shrink-0" aria-hidden="true" />
      </button>
      <SettingsPopover
        open={open}
        anchorRef={trigger}
        onClose={() => setOpen(false)}
        role="listbox"
        label="Instances"
        id={listId}
        matchAnchorWidth
      >
        {instances.map((widget, index) => (
          <button
            key={widget.id}
            type="button"
            role="option"
            aria-selected={widget.id === widgetId}
            tabIndex={widget.id === widgetId ? 0 : -1}
            onKeyDown={(event) => {
              const step =
                event.key === 'ArrowDown'
                  ? 1
                  : event.key === 'ArrowUp'
                    ? -1
                    : 0;
              if (step || event.key === 'Home' || event.key === 'End') {
                event.preventDefault();
                const next =
                  event.key === 'Home'
                    ? 0
                    : event.key === 'End'
                      ? instances.length - 1
                      : (index + step + instances.length) % instances.length;
                event.currentTarget.parentElement
                  ?.querySelectorAll<HTMLButtonElement>('[role="option"]')
                  ?.[next]?.focus();
              } else if (event.key === 'Tab') {
                trigger.current?.focus();
                setOpen(false);
              }
            }}
            onClick={() => {
              setOpen(false);
              trigger.current?.focus();
              if (widget.id !== widgetId) select(widget.id);
            }}
            className={`flex min-h-8 items-center gap-2 rounded border px-2 py-1 text-sm cursor-pointer ${
              widget.id === widgetId
                ? 'border-accent-500 bg-accent-500/10'
                : 'border-transparent hover:bg-slate-800'
            }`}
          >
            <InstanceLabel
              widget={widget}
              isPrimary={widget.id === widgetType}
            />
          </button>
        ))}
      </SettingsPopover>
      {isGantryOnly && (
        <span
          className="flex-none px-1.5 py-0.5 text-xs font-bold uppercase tracking-wider rounded bg-amber-500/20 text-amber-300 border border-amber-500/40"
          title="Only shown docked in the Gantry, never on the overlay."
        >
          Gantry
        </span>
      )}
      <button
        type="button"
        onClick={add}
        title="New instance"
        aria-label="New instance"
        className={iconButton}
      >
        <PlusIcon size={16} weight="bold" />
      </button>
      <button
        type="button"
        onClick={duplicate}
        disabled={!current}
        title="Duplicate instance"
        aria-label="Duplicate instance"
        className={iconButton}
      >
        <CopyIcon size={16} />
      </button>
      <button
        type="button"
        onClick={() => setConfirmDelete(true)}
        disabled={isPrimary}
        title={
          isPrimary
            ? 'The default instance cannot be deleted. Disable it instead.'
            : 'Delete Instance'
        }
        aria-label="Delete Instance"
        className={iconButton}
      >
        <TrashIcon size={16} />
      </button>
      <ConfirmDialog
        isOpen={confirmDelete}
        title="Delete Instance"
        message={`Delete ${widgetId} and all its settings? This cannot be undone.`}
        confirmText="Delete"
        onConfirm={() => {
          setConfirmDelete(false);
          remove();
        }}
        onCancel={() => setConfirmDelete(false)}
      />
    </div>
  );
};
