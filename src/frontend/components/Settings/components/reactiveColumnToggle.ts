import { normalizeReactiveColumns } from '@irdashies/types';
import { REACTIVE_COLUMNS } from '../../Standings/reactiveColumns';

/**
 * The Hide when empty checkbox for a supported Standings or Relative column.
 */
export const reactiveColumnToggle = (
  id: string,
  reactiveColumns: readonly string[] | undefined,
  onChange: (reactiveColumns: string[]) => void
) => {
  if (!Object.hasOwn(REACTIVE_COLUMNS, id)) return undefined;
  const current = normalizeReactiveColumns(reactiveColumns);
  return {
    enabled: current.includes(id),
    onToggle: (on: boolean) => {
      const others = current.filter((column) => column !== id);
      onChange(on ? [...others, id] : others);
    },
  };
};
