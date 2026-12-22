import { createContext, useContext, useId } from 'react';
import { CheckIcon } from '@phosphor-icons/react';
import { ToggleSwitch } from './ToggleSwitch';

interface SettingToggleRowProps {
  title: string;
  description?: string;
  enabled: boolean;
  onToggle: (enabled: boolean) => void;
}

export const NestedSettings = createContext(false);

export function SettingCheckboxRow({
  title,
  description,
  enabled,
  onToggle,
}: SettingToggleRowProps) {
  const descriptionId = useId();
  return (
    <label className="group flex min-h-6 cursor-pointer items-center justify-between gap-3 text-sm text-slate-300 hover:text-slate-100">
      <span>
        {title}
        {description && (
          <span
            id={descriptionId}
            className="mt-1 block text-sm text-slate-400"
          >
            {description}
          </span>
        )}
      </span>
      <span className="relative flex size-6 shrink-0 items-center justify-end">
        <input
          type="checkbox"
          aria-label={title}
          aria-describedby={description ? descriptionId : undefined}
          checked={enabled}
          onChange={(event) => onToggle(event.currentTarget.checked)}
          className="peer size-4 cursor-pointer appearance-none rounded-sm border border-settings-boundary bg-settings-control checked:border-accent-400 checked:bg-accent-500 group-hover:border-slate-300 forced-colors:appearance-auto"
        />
        <CheckIcon
          aria-hidden
          size={12}
          weight="bold"
          className="pointer-events-none absolute right-0.5 hidden text-on-accent peer-checked:block forced-colors:hidden!"
        />
      </span>
    </label>
  );
}

export function SettingToggleRow(props: SettingToggleRowProps) {
  const nested = useContext(NestedSettings);
  if (nested) return <SettingCheckboxRow {...props} />;
  const { title, description, enabled, onToggle } = props;
  return (
    <div className="flex min-h-9 items-center justify-between gap-5">
      <div>
        <h4 className="text-md font-medium text-slate-300">{title}</h4>
        {description && (
          <p className="mt-1 text-sm text-slate-400">{description}</p>
        )}
      </div>

      <ToggleSwitch enabled={enabled} onToggle={onToggle} ariaLabel={title} />
    </div>
  );
}
