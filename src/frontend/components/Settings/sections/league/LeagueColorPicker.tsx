import { useId, useRef, useState } from 'react';
import { SettingsPopover } from '../../components/SettingsPopover';
import { LEAGUE_COLOR_SWATCHES } from './leagueEdits';
import { useT } from '@irdashies/i18n';

export const LeagueColorPicker = ({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (color: string) => void;
}) => {
  const t = useT('settings');
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const current = value.toLowerCase();
  const choose = (color: string) => {
    onChange(color);
    setOpen(false);
    triggerRef.current?.focus();
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        title={value}
        onClick={() => setOpen((isOpen) => !isOpen)}
        className="grid h-9 w-12 shrink-0 place-items-center rounded border border-settings-boundary bg-slate-900 p-1 hover:bg-settings-hover"
      >
        <span
          aria-hidden="true"
          className="size-full rounded-sm"
          style={{ backgroundColor: value }}
        />
      </button>
      <SettingsPopover
        open={open}
        anchorRef={triggerRef}
        onClose={() => setOpen(false)}
        id={panelId}
        label={t('control.listOptions.ariaLabel', { label })}
        minWidth={216}
      >
        <div className="grid grid-cols-6 gap-1 p-1">
          {LEAGUE_COLOR_SWATCHES.map((swatch) => (
            <button
              key={swatch.hex}
              type="button"
              aria-label={t(swatch.name)}
              aria-pressed={swatch.hex === current}
              title={`${t(swatch.name)} ${swatch.hex}`}
              onClick={() => choose(swatch.hex)}
              className={`size-7 rounded-sm border ${
                swatch.hex === current
                  ? 'border-slate-200 ring-2 ring-accent-400'
                  : 'border-slate-700 hover:border-slate-300'
              }`}
              style={{ backgroundColor: swatch.hex }}
            />
          ))}
        </div>
        <label className="flex items-center gap-2 border-t border-slate-700 px-2 pb-1 pt-2 text-sm text-slate-300">
          <input
            type="color"
            aria-label={t('league.customColor')}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            className="h-7 w-10 cursor-pointer rounded border border-settings-boundary bg-slate-900 p-0.5"
          />
          {t('league.customColor')}
        </label>
      </SettingsPopover>
    </>
  );
};
