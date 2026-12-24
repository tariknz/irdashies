import { useId, useRef, useState } from 'react';
import { CaretDownIcon } from '@phosphor-icons/react';
import type { LeagueClass } from '@irdashies/types';
import { SettingsPopover } from '../../components/SettingsPopover';
import { useT } from '@irdashies/i18n';

const Swatch = ({ color }: { color: string }) => (
  <span
    aria-hidden="true"
    className="size-3 shrink-0 rounded-sm border border-slate-700"
    style={{ backgroundColor: color }}
  />
);

export const LeagueClassSelect = ({
  label,
  value,
  classes,
  compact = false,
  onChange,
}: {
  label: string;
  value: string | undefined;
  compact?: boolean;
  classes: LeagueClass[];
  onChange: (classId: string | undefined) => void;
}) => {
  const t = useT('settings');
  const className = (leagueClass: LeagueClass) =>
    leagueClass.name || t('league.unnamedClass');
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const selected = classes.find((leagueClass) => leagueClass.id === value);
  const choose = (classId: string | undefined) => {
    onChange(classId);
    setOpen(false);
    triggerRef.current?.focus();
  };
  const option = (
    key: string,
    isSelected: boolean,
    onClick: () => void,
    content: React.ReactNode
  ) => (
    <button
      key={key}
      type="button"
      aria-pressed={isSelected}
      onClick={onClick}
      className={`flex w-full items-center gap-2 px-2 py-2 text-left text-sm transition-colors ${
        isSelected
          ? 'bg-accent-600 text-on-accent'
          : 'text-slate-200 hover:bg-settings-hover'
      }`}
    >
      {content}
    </button>
  );

  return (
    <div className="relative w-40">
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => setOpen((current) => !current)}
        className={`settings-field flex w-full items-center justify-between gap-2 text-left hover:bg-settings-hover ${compact ? 'min-h-7! py-0.5!' : ''}`}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2">
          {selected && <Swatch color={selected.color} />}
          <span className="truncate">
            {selected ? className(selected) : t('league.noClass')}
          </span>
        </span>
        <CaretDownIcon
          size={16}
          className={`shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>
      <SettingsPopover
        open={open}
        anchorRef={triggerRef}
        onClose={() => setOpen(false)}
        id={listId}
        label={t('control.listOptions.ariaLabel', { label })}
        minWidth={160}
      >
        {option(
          'none',
          !selected,
          () => choose(undefined),
          <span className="truncate">{t('league.noClass')}</span>
        )}
        {classes.map((leagueClass) =>
          option(
            leagueClass.id,
            leagueClass.id === selected?.id,
            () => choose(leagueClass.id),
            <>
              <Swatch color={leagueClass.color} />
              <span className="truncate">{className(leagueClass)}</span>
            </>
          )
        )}
      </SettingsPopover>
    </div>
  );
};
