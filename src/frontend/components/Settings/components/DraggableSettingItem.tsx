import { Children, ReactNode, useState } from 'react';
import { CaretRightIcon, DotsSixVerticalIcon } from '@phosphor-icons/react';
import { ToggleSwitch } from './ToggleSwitch';
import { ReorderControls } from './ReorderControls';
import { SortableItemProps } from '../../SortableList';

interface DraggableSettingItemProps {
  label: string;
  enabled: boolean;
  onToggle: (enabled: boolean) => void;
  sortableProps: SortableItemProps;
  showToggle?: boolean;
  /**
   * Optional "Reactive" switch beside the enable switch. A reactive column
   * stays hidden until some driver has data for it.
   */
  reactive?: { enabled: boolean; onToggle: (enabled: boolean) => void };
  children?: ReactNode;
}

export function DraggableSettingItem({
  label,
  enabled,
  onToggle,
  sortableProps: {
    dragHandleProps,
    itemProps: { ref, ...itemProps },
    isDragging,
    onMoveUp,
    onMoveDown,
    position,
    total,
  },
  showToggle = true,
  reactive,
  children,
}: DraggableSettingItemProps) {
  // A manual collapse lasts only until the item is disabled.
  const [collapsed, setCollapsed] = useState(false);
  if (!enabled && collapsed) setCollapsed(false);

  const hasOptions =
    (!showToggle || enabled) && Children.toArray(children).length > 0;
  const collapsible = showToggle && hasOptions;
  const open = hasOptions && (!collapsible || !collapsed);

  return (
    <div {...itemProps}>
      <div
        ref={ref}
        data-sortable-content
        data-dragging={isDragging || undefined}
        className={`relative border-b border-slate-700 px-1 ${open ? 'pb-2' : ''} ${
          isDragging
            ? 'z-10 rounded bg-[color-mix(in_srgb,var(--color-accent-400)_10%,var(--color-settings-page))] outline-2 -outline-offset-2 outline-dashed outline-accent-400'
            : 'hover:bg-slate-700/25'
        }`}
      >
        <div
          data-sortable-header
          className="flex min-h-10 items-center gap-2 text-sm text-slate-200"
        >
          <div
            {...dragHandleProps}
            title={`Drag to reorder ${label}`}
            className="grid h-9 w-6 shrink-0 cursor-grab place-items-center rounded text-slate-400 hover:bg-settings-hover hover:text-slate-100 active:cursor-grabbing"
          >
            <DotsSixVerticalIcon size={18} weight="bold" aria-hidden />
          </div>
          {collapsible ? (
            <button
              type="button"
              className="flex min-h-9 min-w-0 flex-1 items-center gap-1.5 rounded text-left hover:text-accent-200"
              aria-label={`${label} options`}
              aria-expanded={open}
              onClick={() => setCollapsed(!collapsed)}
            >
              {label}
              <CaretRightIcon
                aria-hidden
                size={14}
                weight="bold"
                className={`shrink-0 text-slate-400 motion-safe:transition-transform ${open ? 'rotate-90' : ''}`}
              />
            </button>
          ) : (
            <span className="min-w-0 flex-1">{label}</span>
          )}
          {isDragging && (
            <span className="shrink-0 text-xs tabular-nums text-accent-200">
              {position} / {total}
            </span>
          )}
          <ReorderControls
            label={label}
            position={position}
            total={total}
            onMoveUp={onMoveUp}
            onMoveDown={onMoveDown}
          />
          {reactive && (
            <div
              className={`flex shrink-0 items-center gap-1.5 ${enabled ? '' : 'invisible'}`}
              title="Reactive: hidden until a driver has data for it. While any column is reactive the widget fits its content; turn them all off for a fixed width."
            >
              <span className="text-xs text-slate-400">Reactive</span>
              <ToggleSwitch
                enabled={reactive.enabled}
                onToggle={reactive.onToggle}
                ariaLabel={`${label} reactive`}
              />
            </div>
          )}
          {showToggle && (
            <ToggleSwitch
              enabled={enabled}
              onToggle={onToggle}
              ariaLabel={label}
            />
          )}
        </div>
        {open && (
          <div
            role="group"
            aria-label={`${label} settings`}
            className="relative flex flex-col gap-2 py-1 pl-8 before:absolute before:inset-y-1 before:left-3 before:w-px before:bg-slate-700"
          >
            {children}
          </div>
        )}
      </div>
    </div>
  );
}
