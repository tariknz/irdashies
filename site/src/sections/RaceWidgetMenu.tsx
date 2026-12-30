import { useEffect, useRef, useState } from 'react';
import { CaretDown, Check, MagnifyingGlass } from '@phosphor-icons/react';
import { filterWidgetGroups, widgetGroups } from '../utils/previewWidgets';
import { useWidgetGroups } from '../utils/useWidgetGroups';
import { useSiteT } from '../i18n/siteLanguage';

export const raceWidgetGroups = widgetGroups('iracing');

export function RaceWidgetMenu({
  activeWidgets,
  onToggle,
}: {
  activeWidgets: ReadonlySet<string>;
  onToggle: (id: string) => void;
}) {
  const t = useSiteT();
  const menuRef = useRef<HTMLDetailsElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState('');
  const groups = filterWidgetGroups(useWidgetGroups(raceWidgetGroups), search);

  useEffect(() => {
    const close = (event: PointerEvent) => {
      const menu = menuRef.current;
      if (
        menu?.open &&
        event.target instanceof Node &&
        !menu.contains(event.target)
      ) {
        menu.open = false;
      }
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, []);

  return (
    <details
      ref={menuRef}
      className="relative"
      onToggle={(event) => {
        if (event.currentTarget.open)
          searchRef.current?.focus({ preventScroll: true });
        else setSearch('');
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          event.currentTarget.open = false;
          event.currentTarget.querySelector('summary')?.focus();
        }
      }}
    >
      <summary className="flex cursor-pointer list-none items-center gap-2 px-2 py-1.5 text-xs font-bold text-slate-300 hover:text-white">
        {t('race.allWidgets')} <CaretDown size={14} />
      </summary>
      <div className="absolute right-0 top-full mt-2 flex max-h-[min(28rem,75dvh)] w-72 flex-col rounded-md border border-slate-700 bg-slate-900 shadow-xl">
        <label className="m-2 flex shrink-0 items-center gap-2 rounded border border-slate-700 bg-slate-950 px-3 text-slate-400 focus-within:border-slate-500">
          <MagnifyingGlass size={16} />
          <input
            ref={searchRef}
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            aria-label={t('race.searchWidgets.ariaLabel')}
            placeholder={t('widgets.search')}
            className="min-w-0 flex-1 bg-transparent py-2 text-sm text-white outline-none placeholder:text-slate-400"
          />
        </label>
        <div
          key={search}
          className="overflow-y-auto overscroll-contain px-2 pb-2"
        >
          {!groups.length && (
            <p role="status" className="px-3 py-2 text-sm text-slate-400">
              {t('widgets.noneFound')}
            </p>
          )}
          {groups.map(({ category, name: categoryName, widgets }) => (
            <div key={category} role="group" aria-label={categoryName}>
              <h3 className="px-3 pt-3 pb-1 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                {categoryName}
              </h3>
              {widgets.map(({ id, name }) => (
                <button
                  key={id}
                  aria-pressed={activeWidgets.has(id)}
                  onClick={() => onToggle(id)}
                  className="flex w-full cursor-pointer items-center justify-between gap-2 rounded px-3 py-1.5 text-left text-sm text-slate-300 hover:bg-slate-800 aria-pressed:text-white"
                >
                  {name}
                  {activeWidgets.has(id) && (
                    <Check weight="bold" className="text-red-500" />
                  )}
                </button>
              ))}
            </div>
          ))}
        </div>
      </div>
    </details>
  );
}
