import { REACTIVE_COLUMNS } from '../../Standings/reactiveColumns';

/**
 * The Reactive switch for one Standings or Relative column, or undefined for
 * a column that cannot be reactive. No column is reactive until the user
 * turns it on, so saved profiles keep their fixed width.
 */
export const reactiveColumnToggle = (
  id: string,
  reactiveColumns: readonly string[] | undefined,
  onChange: (reactiveColumns: string[]) => void
) => {
  if (!(id in REACTIVE_COLUMNS)) return undefined;
  const current = reactiveColumns ?? [];
  return {
    enabled: current.includes(id),
    onToggle: (on: boolean) => {
      const others = current.filter((column) => column !== id);
      onChange(on ? [...others, id] : others);
    },
  };
};
