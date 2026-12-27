import {
  DEFAULT_LAP_TRACE_LAYOUT_TREE,
  type LapTraceElementId,
  type LayoutNode,
} from '@irdashies/types';
import { layoutTreeHas, resolveLayoutTree } from '@irdashies/domain/layoutTree';

export type { LapTraceElementId } from '@irdashies/types';

export const LAP_TRACE_ELEMENTS: {
  id: LapTraceElementId;
  labelKey: string;
}[] = [
  { id: 'plot', labelKey: 'layout.element.trace' },
  { id: 'corners', labelKey: 'layout.element.lastCorner' },
  { id: 'cornerSpeeds', labelKey: 'layout.element.cornerSpeeds' },
  { id: 'brakeCue', labelKey: 'layout.element.countdown' },
];

/** Which side of the trace an element sits on. */
export type LapTraceElementSide = 'left' | 'right' | 'top' | 'bottom';

const defaultTree = () => DEFAULT_LAP_TRACE_LAYOUT_TREE;

/**
 * The saved tree, or the default one when it is missing or damaged. Configs
 * saved before the layout editor get theirs from the dashboard-load migration.
 */
export const resolveLapTraceLayoutTree = (saved: unknown): LayoutNode =>
  resolveLayoutTree(saved, defaultTree);

/** One container's entries, as subtrees or as an element of a box. */
const entriesOf = (node: LayoutNode): (LayoutNode | string)[] =>
  node.type === 'box' ? [...new Set(node.widgets)] : node.children;

const entryHas = (entry: LayoutNode | string, element: string): boolean =>
  typeof entry === 'string' ? entry === element : layoutTreeHas(entry, element);

/** The containers from the root down to the element, innermost last. */
const pathTo = (node: LayoutNode, element: string): LayoutNode[] => {
  if (!layoutTreeHas(node, element)) return [];
  if (node.type === 'box') return [node];
  const child = node.children.find((c) => layoutTreeHas(c, element));
  return child ? [node, ...pathTo(child, element)] : [node];
};

/**
 * Which side of another element (the trace unless told otherwise) an element
 * sits on, read off the innermost container that holds both: a row puts it
 * left or right of the other, a column above or below it. That holds however
 * deep the element sits inside its own branch, so a panel stacked with the
 * bars beside the trace is still beside it. Undefined when the tree lacks
 * either element.
 *
 * The panel and the countdown strip take their orientation from this: beside
 * the plot they run full height, above or below it they run across.
 */
export const lapTraceElementSide = (
  tree: LayoutNode,
  element: LapTraceElementId,
  relativeTo: LapTraceElementId = 'plot'
): LapTraceElementSide | undefined => {
  if (element === relativeTo || !layoutTreeHas(tree, relativeTo)) {
    return undefined;
  }
  const path = pathTo(tree, element);
  for (let depth = path.length - 1; depth >= 0; depth -= 1) {
    const container = path[depth];
    if (!layoutTreeHas(container, relativeTo)) continue;
    const entries = entriesOf(container);
    const index = entries.findIndex((entry) => entryHas(entry, element));
    const otherIndex = entries.findIndex((entry) =>
      entryHas(entry, relativeTo)
    );
    const before = index < otherIndex;
    if (container.direction === 'row') return before ? 'left' : 'right';
    return before ? 'top' : 'bottom';
  }
  return undefined;
};

/**
 * Where the countdown strip sits, which decides whether it runs as a column
 * of bars (left or right) or as one line across (top or bottom).
 *
 * Read against the trace, or against the corner panel when the layout has no
 * trace, or else the corner speeds, so a strip under or over either runs
 * across too. Alone, it runs as bars. Forced to a line, it keeps its side above or below and otherwise
 * counts as below.
 */
export const lapTraceBarSide = (
  tree: LayoutNode,
  forceLine = false
): LapTraceElementSide => {
  const side =
    lapTraceElementSide(tree, 'brakeCue') ??
    lapTraceElementSide(tree, 'brakeCue', 'corners') ??
    lapTraceElementSide(tree, 'brakeCue', 'cornerSpeeds');
  if (forceLine) return side === 'top' ? 'top' : 'bottom';
  return side ?? 'right';
};
