import { useId, useRef, useState } from 'react';
import { CaretDownIcon, CheckIcon } from '@phosphor-icons/react';
import type { League } from '@irdashies/types';
import { SettingsPopover } from '../../components/SettingsPopover';

export const leagueLabel = (league: League) =>
  league.name.trim() || 'Untitled league';

export const LeagueNamePicker = ({
  leagues,
  activeLeagueId,
  onSelect,
  onRename,
}: {
  leagues: League[];
  activeLeagueId: string | null;
  onSelect: (id: string) => void;
  onRename: (name: string) => void;
}) => {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const chooserRef = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const active = leagues.find((league) => league.id === activeLeagueId);

  return (
    <div
      ref={anchorRef}
      className="flex min-h-9 w-64 min-w-0 items-stretch rounded-md border border-settings-boundary bg-settings-control text-sm text-slate-200 transition-colors focus-within:outline-2 focus-within:outline-offset-3 focus-within:outline-accent-400 hover:border-slate-300"
    >
      <input
        ref={inputRef}
        aria-label="League name"
        placeholder={active ? 'Untitled league' : 'No league yet'}
        disabled={!active}
        value={active?.name ?? ''}
        onChange={(event) => onRename(event.target.value)}
        className="min-w-0 flex-1 bg-transparent px-3 py-1.5 outline-none placeholder:text-slate-400 focus-visible:outline-none! disabled:cursor-not-allowed"
      />
      <button
        ref={chooserRef}
        type="button"
        aria-label="Choose a league"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        disabled={leagues.length === 0}
        onClick={() => setOpen((value) => !value)}
        className="grid w-9 shrink-0 place-items-center rounded-r-md text-slate-300 hover:bg-settings-hover disabled:cursor-not-allowed disabled:opacity-45"
      >
        <CaretDownIcon
          size={16}
          className={`transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>
      <SettingsPopover
        open={open}
        anchorRef={anchorRef}
        focusRef={chooserRef}
        onClose={() => setOpen(false)}
        id={listId}
        label="Leagues"
        matchAnchorWidth
      >
        {leagues.map((league) => (
          <button
            key={league.id}
            type="button"
            aria-pressed={league.id === activeLeagueId}
            onClick={() => {
              onSelect(league.id);
              setOpen(false);
              inputRef.current?.focus();
            }}
            className={`flex w-full items-center gap-2 px-2 py-2 text-left text-sm transition-colors ${
              league.id === activeLeagueId
                ? 'bg-accent-600 text-on-accent'
                : 'text-slate-200 hover:bg-settings-hover'
            }`}
          >
            <span className="min-w-0 flex-1 truncate">
              {leagueLabel(league)}
            </span>
            {league.id === activeLeagueId && (
              <CheckIcon size={14} aria-hidden="true" />
            )}
          </button>
        ))}
      </SettingsPopover>
    </div>
  );
};
