import type { InputConfig, LayoutNode } from '@irdashies/types';
import { resolveLayoutTree } from '@irdashies/domain/layoutTree';

export { hasLayoutTree, isEmptyLayoutTree } from '@irdashies/domain/layoutTree';

export type InputElementId = 'trace' | 'bar' | 'gear' | 'abs' | 'steer';

export const INPUT_ELEMENTS: {
  id: InputElementId;
  /** Key of the name in `widgets/input.json`. */
  labelKey: string;
}[] = [
  { id: 'trace', labelKey: 'layout.trace' },
  { id: 'bar', labelKey: 'layout.bar' },
  { id: 'gear', labelKey: 'layout.gear' },
  { id: 'abs', labelKey: 'layout.abs' },
  { id: 'steer', labelKey: 'layout.steer' },
];

type LegacyLayoutConfig = Pick<
  InputConfig,
  'trace' | 'bar' | 'gear' | 'abs' | 'steer' | 'displayOrder'
>;

const isElementId = (id: string): id is InputElementId =>
  INPUT_ELEMENTS.some((e) => e.id === id);

/**
 * Builds a tree that matches the layout from before the layout editor:
 * enabled elements in one row, ordered by displayOrder.
 */
export const buildDefaultInputTree = (
  config: LegacyLayoutConfig
): LayoutNode => {
  // Ring steer already shows gear and speed in its centre.
  const steerIsRing =
    config.steer?.enabled && config.steer.config?.style === 'ring';

  const enabled: Record<InputElementId, boolean> = {
    trace: !!config.trace?.enabled,
    bar: !!config.bar?.enabled,
    gear: !!config.gear?.enabled && !steerIsRing,
    abs: !!config.abs?.enabled,
    steer: !!config.steer?.enabled,
  };

  const order = (config.displayOrder ?? []).filter(isElementId);
  const remaining = INPUT_ELEMENTS.map((e) => e.id).filter(
    (id) => !order.includes(id)
  );
  const ids = [...new Set([...order, ...remaining])].filter(
    (id) => enabled[id]
  );

  const weightOf = (id: InputElementId) => {
    if (id === 'trace') return 4;
    if (id === 'steer' && steerIsRing) return 2;
    return 1;
  };

  return {
    id: 'input-root',
    type: 'split',
    direction: 'row',
    children: ids.map((id) => ({
      id: `input-box-${id}`,
      type: 'box',
      direction: 'col',
      widgets: [id],
      weight: weightOf(id),
    })),
  };
};

/** The saved tree, or one built from the enabled flags when there is none. */
export const getInputLayoutTree = (
  config: LegacyLayoutConfig & { layoutTree?: LayoutNode }
): LayoutNode =>
  resolveLayoutTree(config.layoutTree, () => buildDefaultInputTree(config));
