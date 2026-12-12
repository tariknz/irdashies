import { useId } from 'react';
import { CopyIcon, PlusIcon, XIcon } from '@phosphor-icons/react';
import type { WidgetId } from '@irdashies/types';
import { useWidgetInstances } from '../hooks/useWidgetInstances';

export interface WidgetInstanceManagerProps {
  widgetType: WidgetId;
  widgetId: string;
}

const iconButton =
  'rounded-md p-1.5 text-slate-300 hover:bg-slate-700 hover:text-white focus-visible:outline-accent-400 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent';

export const WidgetInstanceManager = ({
  widgetType,
  widgetId,
}: WidgetInstanceManagerProps) => {
  const { instances, isPrimary, select, add, duplicate, remove } =
    useWidgetInstances(widgetType, widgetId);
  const selectId = useId();
  const isGantryOnly =
    instances.find((w) => w.id === widgetId)?.placement === 'gantry';

  return (
    <div className="flex min-w-0 items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2">
      <label
        htmlFor={selectId}
        className="flex-none text-sm font-medium text-slate-200"
      >
        Instance
      </label>
      <select
        id={selectId}
        value={widgetId}
        onChange={(e) => select(e.target.value)}
        className="settings-field flex-1"
      >
        {instances.map((w) => (
          <option key={w.id} value={w.id}>
            {w.placement === 'gantry' ? `${w.id} (Gantry)` : w.id}
          </option>
        ))}
      </select>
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
        <PlusIcon size={16} />
      </button>
      <button
        type="button"
        onClick={duplicate}
        title="Duplicate instance"
        aria-label="Duplicate instance"
        className={iconButton}
      >
        <CopyIcon size={16} />
      </button>
      <button
        type="button"
        onClick={remove}
        disabled={isPrimary}
        title={
          isPrimary
            ? 'The default instance cannot be deleted. Disable it instead.'
            : 'Delete Instance'
        }
        aria-label="Delete Instance"
        className={iconButton}
      >
        <XIcon size={16} />
      </button>
    </div>
  );
};
