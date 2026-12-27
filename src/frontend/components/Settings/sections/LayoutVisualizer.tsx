import { Fragment, useId, useRef, useState } from 'react';
import { LayoutNode, BoxConfig } from '@irdashies/types';
import { DotsSixVerticalIcon, TrashIcon } from '@phosphor-icons/react';
import { useT } from '@irdashies/i18n';

// --- Types ---
type DropZone = 'top' | 'bottom' | 'left' | 'right' | 'center' | null;

interface DragState {
  draggedNode: LayoutNode | null;
  targetId: string | null;
  dropZone: DropZone;
  sourceBoxId: string | null;
  widgetIdx: number | null;
  targetWidgetIdx: number | null;
}

// --- Utils ---
const generateId = () => Math.random().toString(36).substring(2, 9);

// Convert flat config to Tree (Migration Helper)
export const migrateToTree = (flatConfig: BoxConfig[]): LayoutNode => {
  if (!flatConfig || flatConfig.length === 0) {
    return {
      id: 'root-default',
      type: 'split',
      direction: 'col',
      children: [
        {
          id: generateId(),
          type: 'box',
          widgets: ['fuelLevel', 'lapsRemaining'],
          direction: 'row',
          weight: 1,
        },
        {
          id: generateId(),
          type: 'box',
          widgets: ['consumption'],
          direction: 'col',
          weight: 1,
        },
      ],
    };
  }

  const children: LayoutNode[] = flatConfig
    .map((box) => {
      // Create a Box Node for each legacy box configuration
      // Legacy boxes had 'widgets' array and 'flow' (horizontal/vertical)
      return {
        id: box.id || generateId(),
        type: 'box',
        widgets: box.widgets,
        direction: box.flow === 'horizontal' ? 'row' : 'col',
        weight: 1,
      };
    })
    .filter(Boolean) as LayoutNode[];

  if (children.length === 1) return children[0];

  return {
    id: 'root-migrated',
    type: 'split',
    direction: 'col', // Default legacy stack was vertical
    children,
  };
};

const calculateDropZone = (
  e: React.DragEvent,
  element: HTMLElement
): DropZone => {
  const rect = element.getBoundingClientRect();
  const x = e.clientX - rect.left;
  const y = e.clientY - rect.top;

  const relX = x / rect.width;
  const relY = y / rect.height;

  // 25% edge zones
  if (relY < 0.25) return 'top';
  if (relY > 0.75) return 'bottom';
  if (relX < 0.25) return 'left';
  if (relX > 0.75) return 'right';

  return 'center';
};

type ResizePhase = 'start' | 'preview' | 'commit' | 'cancel' | 'set';

type ResizeHandler = (
  phase: ResizePhase,
  splitId: string,
  pairIds: [string, string],
  weights?:
    [number, number] | ((first: number, pair: number) => [number, number])
) => void;

const MIN_SHARE = 0.1;
const KEYBOARD_STEP = 0.05;

const clampFirst = (nextFirst: number, first: number, pair: number) =>
  Math.min(
    Math.max(pair * (1 - MIN_SHARE), first),
    Math.max(Math.min(pair * MIN_SHARE, first), nextFirst)
  );

const siblingWeights = (
  node: LayoutNode,
  splitId: string,
  [firstId, secondId]: [string, string]
): [number, number] | null => {
  if (node.type !== 'split') return null;
  if (node.id === splitId) {
    const index = node.children.findIndex((child) => child.id === firstId);
    const next = node.children[index + 1];
    if (index < 0 || next?.id !== secondId) return null;
    return [node.children[index].weight || 1, next.weight || 1];
  }
  for (const child of node.children) {
    const found = siblingWeights(child, splitId, [firstId, secondId]);
    if (found) return found;
  }
  return null;
};

const setSiblingWeights = (
  node: LayoutNode,
  splitId: string,
  [firstId, secondId]: [string, string],
  [first, second]: [number, number]
): LayoutNode | null => {
  if (node.type !== 'split') return null;
  if (node.id !== splitId) {
    for (const [i, child] of node.children.entries()) {
      const updated = setSiblingWeights(
        child,
        splitId,
        [firstId, secondId],
        [first, second]
      );
      if (updated) {
        const children = [...node.children];
        children[i] = updated;
        return { ...node, children };
      }
    }
    return null;
  }
  const index = node.children.findIndex((child) => child.id === firstId);
  if (index < 0 || node.children[index + 1]?.id !== secondId) return null;
  const children = [...node.children];
  children[index] = { ...children[index], weight: first };
  children[index + 1] = { ...children[index + 1], weight: second };
  return { ...node, resized: true, children };
};

const SplitDivider = ({
  split,
  index,
  onResize,
  availableWidgets,
}: {
  split: Extract<LayoutNode, { type: 'split' }>;
  index: number;
  onResize: ResizeHandler;
  availableWidgets: { id: string; label: string }[];
}) => {
  const t = useT('settings');
  const drag = useRef<{
    pointerId: number;
    start: number;
    size: number;
    total: number;
    first: number;
    pair: number;
    pairIds: [string, string];
    last: number;
    moved: boolean;
  } | null>(null);
  const row = split.direction === 'row';
  const before = split.children[index];
  const after = split.children[index + 1];
  const first = before.weight || 1;
  const pair = first + (after.weight || 1);
  const pairIds: [string, string] = [before.id, after.id];
  const share = Math.round((first / pair) * 100);
  const nodeLabel = (node: LayoutNode) =>
    getUsedWidgetIds(node)
      .map((id) => getWidgetLabel(id, availableWidgets))
      .join(', ') || t('layoutEditor.emptyGroup');

  const resize = (
    nextFirst: number,
    phase: 'preview' | 'commit',
    target: { pair: number; pairIds: [string, string]; first: number } = {
      pair,
      pairIds,
      first,
    }
  ) => {
    const clamped = clampFirst(nextFirst, target.first, target.pair);
    onResize(phase, split.id, target.pairIds, [clamped, target.pair - clamped]);
    return clamped;
  };

  const position = (e: React.PointerEvent) => (row ? e.clientX : e.clientY);

  return (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation={row ? 'vertical' : 'horizontal'}
      aria-label={t('layoutEditor.resize.ariaLabel', {
        before: nodeLabel(before),
        after: nodeLabel(after),
      })}
      aria-valuemin={Math.min(MIN_SHARE * 100, share)}
      aria-valuemax={Math.max((1 - MIN_SHARE) * 100, share)}
      aria-valuenow={share}
      className={`group/divider flex flex-none touch-none items-center justify-center outline-none ${row ? '-mx-1 w-3 cursor-col-resize py-2' : '-my-1 h-3 cursor-row-resize px-2'}`}
      onPointerDown={(e) => {
        if (e.button !== 0 || drag.current) return;
        const size = Array.from(e.currentTarget.parentElement?.children ?? [])
          .filter((element) => element.getAttribute('role') !== 'separator')
          .reduce((sum, element) => {
            const rect = element.getBoundingClientRect();
            return sum + (row ? rect.width : rect.height);
          }, 0);
        if (!(size > 0)) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture?.(e.pointerId);
        drag.current = {
          pointerId: e.pointerId,
          start: position(e),
          size,
          total: split.children.reduce(
            (sum, child) => sum + (child.weight || 1),
            0
          ),
          first,
          pair,
          pairIds,
          last: first,
          moved: false,
        };
        onResize('start', split.id, pairIds);
      }}
      onPointerMove={(e) => {
        const state = drag.current;
        if (!state || e.pointerId !== state.pointerId) return;
        if (!state.moved && position(e) === state.start) return;
        state.moved = true;
        state.last = resize(
          state.first +
            ((position(e) - state.start) / state.size) * state.total,
          'preview',
          state
        );
      }}
      onPointerUp={(e) => {
        const state = drag.current;
        if (!state || e.pointerId !== state.pointerId) return;
        drag.current = null;
        if (state.moved) resize(state.last, 'commit', state);
        else onResize('cancel', split.id, state.pairIds);
      }}
      onPointerCancel={(e) => {
        const state = drag.current;
        if (!state || e.pointerId !== state.pointerId) return;
        drag.current = null;
        onResize('cancel', split.id, state.pairIds);
      }}
      onLostPointerCapture={(e) => {
        const state = drag.current;
        if (!state || e.pointerId !== state.pointerId) return;
        drag.current = null;
        onResize('cancel', split.id, state.pairIds);
      }}
      onKeyDown={(e) => {
        const step =
          e.key === (row ? 'ArrowLeft' : 'ArrowUp')
            ? -1
            : e.key === (row ? 'ArrowRight' : 'ArrowDown')
              ? 1
              : 0;
        if (!step) return;
        e.preventDefault();
        onResize('set', split.id, pairIds, (savedFirst, savedPair) => {
          const clamped = clampFirst(
            savedFirst + step * KEYBOARD_STEP * savedPair,
            savedFirst,
            savedPair
          );
          return [clamped, savedPair - clamped];
        });
      }}
    >
      <span
        className={`rounded-full bg-slate-600 transition-colors group-hover/divider:bg-accent-400 group-focus-visible/divider:bg-accent-400 ${row ? 'h-full w-0.5' : 'h-0.5 w-full'}`}
      />
    </div>
  );
};

// --- Recursive Renderer ---
const getUsedWidgetIds = (node: LayoutNode): string[] => {
  if (!node) return [];
  if (node.type === 'box') return node.widgets || [];
  return node.children?.flatMap(getUsedWidgetIds) || [];
};

const MOVED_TEXT = {
  first: 'layoutEditor.moved.firstIn',
  last: 'layoutEditor.moved.lastIn',
  top: 'layoutEditor.moved.above',
  bottom: 'layoutEditor.moved.below',
  left: 'layoutEditor.moved.leftOf',
  right: 'layoutEditor.moved.rightOf',
} as const;

const getWidgetLabel = (
  id: string,
  availableWidgets: { id: string; label: string }[]
) => availableWidgets.find((w) => w.id === id)?.label || id;

const RecursiveRenderer = ({
  node,
  onDragStart,
  onDragOver,
  onDrop,
  onRemoveBox,
  onRemoveWidgetFromBox,
  dragState,
  availableWidgets,
  onResize,
  resizeColumnsOnly = false,
}: {
  node: LayoutNode;
  onDragStart: (
    e: React.DragEvent,
    node: LayoutNode,
    sourceBoxId?: string,
    widgetIdx?: number
  ) => void;
  onDragOver: (
    e: React.DragEvent,
    node: LayoutNode,
    widgetIdx?: number,
    isAfter?: boolean
  ) => void;
  onDrop: (e: React.DragEvent, targetNode: LayoutNode) => void;
  onRemoveBox: (nodeId: string) => void;
  onRemoveWidgetFromBox: (boxId: string, widgetIndex: number) => void;
  dragState: DragState;
  availableWidgets: { id: string; label: string }[];
  onResize?: ResizeHandler;
  resizeColumnsOnly?: boolean;
}) => {
  const t = useT('settings');
  const isTarget = dragState.targetId === node.id;
  const dropZone = isTarget ? dragState.dropZone : null;

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    // Only clear if we are leaving to something that isn't a child
    const rect = e.currentTarget.getBoundingClientRect();
    if (
      e.clientX < rect.left ||
      e.clientX >= rect.right ||
      e.clientY < rect.top ||
      e.clientY >= rect.bottom
    ) {
      onDragOver(e, { id: '' } as LayoutNode); // Use empty string for ID as a sentinel to clear
    }
  };

  if (!node || !node.type) {
    return (
      <div className="p-2 m-1 bg-red-900/50 border border-red-500 text-red-200 text-xs rounded">
        {t('layoutEditor.invalidNode')}
      </div>
    );
  }

  if (node.type === 'box') {
    return (
      <div
        className="relative flex-1 min-w-0 min-h-0 border border-settings-boundary rounded p-1 m-1 transition-all flex flex-col gap-1 hover:border-accent-400 group/box"
        onDragOver={(e) => onDragOver(e, node)}
        onDragLeave={handleDragLeave}
        onDrop={(e) => onDrop(e, node)}
        style={{ flexGrow: node.weight || 1 }}
      >
        <div className="flex justify-between items-center px-1">
          <div
            className="w-full flex gap-1 overflow-hidden"
            draggable
            onDragStart={(e) => onDragStart(e, node)}
          >
            <DotsSixVerticalIcon className="text-slate-600 cursor-grab" />
            <span className="sr-only">{t('layoutEditor.group')}</span>
          </div>
          <button
            type="button"
            aria-label={
              node.widgets?.length
                ? t('layoutEditor.removeGroup.ariaLabel', {
                    widgets: node.widgets
                      .map((id) => getWidgetLabel(id, availableWidgets))
                      .join(', '),
                  })
                : t('layoutEditor.removeEmptyGroup.ariaLabel')
            }
            onClick={(e) => {
              e.stopPropagation();
              onRemoveBox(node.id);
            }}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-slate-400 hover:text-red-300 focus-visible:text-red-300"
          >
            <TrashIcon size={12} />
          </button>
        </div>

        <div
          className={`p-1 flex-1 flex gap-2 overflow-auto ${node.direction === 'row' ? 'flex-row' : 'flex-col'}`}
        >
          {node.widgets?.map((wId, idx) => {
            const isTargetWidget =
              dragState.targetId === node.id &&
              dragState.targetWidgetIdx === idx;
            const isReordering =
              dragState.targetId === node.id && dragState.dropZone === 'center';

            return (
              <div
                key={`${node.id}-${wId}`}
                className="relative flex min-w-28 shrink-0 items-center group/widget-container"
              >
                {isTargetWidget && isReordering && (
                  <div
                    className={`absolute ${node.direction === 'row' ? '-left-1 top-0 bottom-0 w-0.5' : '-top-1 left-0 right-0 h-0.5'} bg-accent-400 shadow-[0_0_8px_var(--color-accent-400)] z-20`}
                  />
                )}

                <div
                  draggable
                  onDragStart={(e) => {
                    e.stopPropagation();
                    onDragStart(
                      e,
                      {
                        id: generateId(),
                        type: 'box',
                        widgets: [wId],
                        direction: 'col',
                        weight: 1,
                      },
                      node.id,
                      idx
                    );
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const rect = e.currentTarget.getBoundingClientRect();
                    const isAfter =
                      node.direction === 'row'
                        ? e.clientX - rect.left > rect.width / 2
                        : e.clientY - rect.top > rect.height / 2;

                    onDragOver(e, node, idx, isAfter);
                  }}
                  className={`bg-slate-800 hover:bg-settings-hover border min-h-9 p-1.5 flex flex-1 items-center gap-2 justify-between group/widget min-w-0 cursor-grab active:cursor-grabbing transition-all ${
                    isTargetWidget && isReordering
                      ? 'border-accent-400 scale-[1.02] shadow-lg z-10 bg-settings-control'
                      : 'border-transparent'
                  }`}
                >
                  <span className="text-xs text-slate-200 truncate">
                    {getWidgetLabel(wId, availableWidgets)}
                  </span>
                  <button
                    type="button"
                    aria-label={t('layoutEditor.removeFromGroup.ariaLabel', {
                      widget: getWidgetLabel(wId, availableWidgets),
                    })}
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveWidgetFromBox(node.id, idx);
                    }}
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-slate-400 hover:text-red-300"
                  >
                    <TrashIcon size={10} />
                  </button>
                </div>

                {isTargetWidget &&
                  isReordering &&
                  idx === node.widgets.length - 1 &&
                  dragState.targetWidgetIdx === node.widgets.length && (
                    <div
                      className={`absolute ${node.direction === 'row' ? '-right-1 top-0 bottom-0 w-0.5' : '-bottom-1 left-0 right-0 h-0.5'} bg-accent-400 shadow-[0_0_8px_var(--color-accent-400)] z-20`}
                    />
                  )}
              </div>
            );
          })}
          {(!node.widgets || node.widgets.length === 0) && (
            <span className="text-xs text-slate-500 italic p-1">
              {t('layoutEditor.empty')}
            </span>
          )}
        </div>

        {dropZone === 'top' && (
          <div className="absolute top-0 left-0 right-0 h-1/4 bg-accent-500/30 border-b-2 border-accent-500 animate-pulse pointer-events-none rounded-t" />
        )}
        {dropZone === 'bottom' && (
          <div className="absolute bottom-0 left-0 right-0 h-1/4 bg-accent-500/30 border-t-2 border-accent-500 animate-pulse pointer-events-none rounded-b" />
        )}
        {dropZone === 'left' && (
          <div className="absolute top-0 left-0 bottom-0 w-1/4 bg-accent-500/30 border-r-2 border-accent-500 animate-pulse pointer-events-none rounded-l" />
        )}
        {dropZone === 'right' && (
          <div className="absolute top-0 right-0 bottom-0 w-1/4 bg-accent-500/30 border-l-2 border-accent-500 animate-pulse pointer-events-none rounded-r" />
        )}
        {dropZone === 'center' && (
          <div className="absolute inset-0 bg-accent-500/20 border-2 border-accent-500 animate-pulse pointer-events-none rounded flex items-center justify-center text-accent-200 font-bold text-xs">
            {t('layoutEditor.addToGroup')}
          </div>
        )}
      </div>
    );
  }

  // Split Node
  return (
    <div
      className={`flex flex-1 min-w-0 min-h-0 p-1 ${node.direction === 'row' ? 'flex-row' : 'flex-col'}`}
      style={{ flexGrow: node.weight || 1 }}
      onDragOver={(e) => onDragOver(e, node)}
      onDragLeave={handleDragLeave}
      onDrop={(e) => onDrop(e, node)}
    >
      {node.children?.map((child, index) => (
        <Fragment key={child.id}>
          {onResize &&
            index > 0 &&
            (!resizeColumnsOnly || node.direction === 'row') && (
              <SplitDivider
                split={node}
                index={index - 1}
                onResize={onResize}
                availableWidgets={availableWidgets}
              />
            )}
          <RecursiveRenderer
            node={child}
            onDragStart={onDragStart}
            onDragOver={onDragOver}
            onDrop={onDrop}
            onRemoveBox={onRemoveBox}
            onRemoveWidgetFromBox={onRemoveWidgetFromBox}
            dragState={dragState}
            availableWidgets={availableWidgets}
            onResize={onResize}
            resizeColumnsOnly={resizeColumnsOnly}
          />
        </Fragment>
      ))}
    </div>
  );
};

// Helper: Tree Updates
const updateTree = (
  root: LayoutNode | null,
  draggedNode: LayoutNode,
  targetNode: LayoutNode,
  zone: DropZone
): LayoutNode | null => {
  if (!root) return draggedNode;

  // Reuse ID if it's already a box in the tree, otherwise it's a new sidebar item
  const boxToInsert = { ...draggedNode, weight: 1 };

  // 1. Remove dragged node ID from tree if it exists
  const removeNodeById = (
    node: LayoutNode,
    idToRemove: string
  ): LayoutNode | null => {
    if (node.id === idToRemove) return null;
    if (node.type === 'split') {
      const newChildren = node.children
        .map((c) => removeNodeById(c, idToRemove))
        .filter(Boolean) as LayoutNode[];
      if (newChildren.length === 0) return null;
      if (newChildren.length === 1)
        return { ...newChildren[0], weight: node.weight };
      return { ...node, children: newChildren };
    }
    return node;
  };

  const cleanTree = removeNodeById(root, draggedNode.id);

  // 2. Intelligent Insert
  const insertNode = (node: LayoutNode | null): LayoutNode => {
    if (!node) return boxToInsert;

    if (node.type === 'split') {
      // If we are dropping on a split node directly (rare but possible)
      if (node.id === targetNode.id) {
        const direction = zone === 'top' || zone === 'bottom' ? 'col' : 'row';
        const isAfter = zone === 'bottom' || zone === 'right';

        if (node.direction === direction) {
          const children = [...node.children];
          if (isAfter) children.push(boxToInsert);
          else children.unshift(boxToInsert);
          return { ...node, children };
        }
      }

      // Check children for target
      const targetIdx = node.children.findIndex((c) => c.id === targetNode.id);
      if (targetIdx !== -1) {
        const direction = zone === 'top' || zone === 'bottom' ? 'col' : 'row';
        const isAfter = zone === 'bottom' || zone === 'right';

        // OPTIMIZATION: If we are splitting in the SAME direction as the parent split,
        // just insert into the parent's children instead of nesting!
        if (node.direction === direction) {
          const newChildren = [...node.children];
          newChildren.splice(
            isAfter ? targetIdx + 1 : targetIdx,
            0,
            boxToInsert
          );
          return { ...node, children: newChildren };
        }

        // Otherwise, we must split this child into a new sub-split
        const newChildren = [...node.children];
        const childToSplit = node.children[targetIdx];
        const splitNode: LayoutNode = {
          id: generateId(),
          type: 'split',
          direction,
          children: isAfter
            ? [{ ...childToSplit, weight: 1 }, boxToInsert]
            : [boxToInsert, { ...childToSplit, weight: 1 }],
          weight: childToSplit.weight || 1,
        };
        newChildren[targetIdx] = splitNode;
        return { ...node, children: newChildren };
      }

      return { ...node, children: node.children.map(insertNode) };
    }

    if (node.id === targetNode.id) {
      // This only happens if we drop on a BOX that is currently the ROOT
      const direction = zone === 'top' || zone === 'bottom' ? 'col' : 'row';
      const isAfter = zone === 'bottom' || zone === 'right';

      if (zone === 'center' && node.type === 'box') {
        // Merge widgets
        const widgetsToAdd =
          draggedNode.type === 'box' ? draggedNode.widgets : [];
        const finalWidgets = [...node.widgets];
        widgetsToAdd.forEach((w) => {
          if (!finalWidgets.includes(w)) finalWidgets.push(w);
        });
        return { ...node, widgets: finalWidgets };
      }

      return {
        id: generateId(),
        type: 'split',
        direction,
        children: isAfter ? [node, boxToInsert] : [boxToInsert, node],
        weight: 1,
      };
    }

    return node;
  };

  // 3. Final Polish: Flatten redundant splits
  const flatten = (node: LayoutNode): LayoutNode => {
    if (node.type !== 'split') return node;

    const children = node.children.map(flatten);

    // If a child is a split node with the SAME direction, merge its children into this one
    const mergedChildren: LayoutNode[] = [];
    children.forEach((child) => {
      if (child.type === 'split' && child.direction === node.direction) {
        mergedChildren.push(...child.children);
      } else {
        mergedChildren.push(child);
      }
    });

    return { ...node, children: mergedChildren };
  };

  const result = insertNode(cleanTree);
  return result ? flatten(result) : null;
};

/** Move one item using the same tree representation as the visual editor. */
export const arrangeLayoutItem = (
  tree: LayoutNode,
  source: { boxId?: string; widgetIndex?: number; widgetId?: string },
  targetId: string,
  placement: 'top' | 'bottom' | 'left' | 'right' | 'first' | 'last'
): LayoutNode => {
  const boxes = layoutBoxes(tree);
  const origin = boxes.find((box) => box.id === source.boxId);
  const target = boxes.find((box) => box.id === targetId);
  if (!target) return tree;
  const widget =
    source.widgetId ??
    (origin?.type === 'box' && source.widgetIndex !== undefined
      ? origin.widgets[source.widgetIndex]
      : undefined);
  const wholeBox = source.widgetIndex === undefined && !source.widgetId;
  if (wholeBox && (!origin || origin.id === targetId)) return tree;
  if (!wholeBox && !widget) return tree;
  if (
    origin?.id === targetId &&
    origin.widgets.length === 1 &&
    !['first', 'last'].includes(placement)
  )
    return tree;

  const remove = (node: LayoutNode): LayoutNode | null => {
    if (node.type === 'box') {
      if (node.id !== source.boxId) return node;
      if (wholeBox) return null;
      const widgets = node.widgets.filter(
        (_, index) => index !== source.widgetIndex
      );
      // Keep the destination when reordering the only item in its group.
      return widgets.length || node.id === targetId
        ? { ...node, widgets }
        : null;
    }
    const children = node.children
      .map(remove)
      .filter((child): child is LayoutNode => !!child);
    return children.length === 0
      ? null
      : children.length === 1
        ? children[0]
        : { ...node, children };
  };
  const remaining = remove(tree);
  const moving: LayoutNode =
    wholeBox && origin
      ? origin
      : {
          id: generateId(),
          type: 'box',
          direction: 'col',
          weight: 1,
          widgets: widget ? [widget] : [],
        };
  if (placement === 'first' || placement === 'last') {
    const merge = (node: LayoutNode): LayoutNode => {
      if (node.type === 'split')
        return { ...node, children: node.children.map(merge) };
      if (node.id !== targetId) return node;
      const added =
        moving.type === 'box'
          ? moving.widgets.filter((id) => !node.widgets.includes(id))
          : [];
      return {
        ...node,
        widgets:
          placement === 'first'
            ? [...added, ...node.widgets]
            : [...node.widgets, ...added],
      };
    };
    return remaining ? merge(remaining) : tree;
  }
  return updateTree(remaining, moving, target, placement) ?? tree;
};

const layoutBoxes = (
  node: LayoutNode
): Extract<LayoutNode, { type: 'box' }>[] =>
  node.type === 'box' ? [node] : node.children.flatMap(layoutBoxes);

const LayoutArrangementControls = ({
  tree,
  onChange,
  availableWidgets,
}: {
  tree: LayoutNode;
  onChange: (tree: LayoutNode) => void;
  availableWidgets: { id: string; label: string }[];
}) => {
  const t = useT('settings');
  const id = useId();
  const [sourceKey, setSourceKey] = useState('');
  const [targetKey, setTargetKey] = useState('');
  const [placement, setPlacement] = useState<
    'top' | 'bottom' | 'left' | 'right' | 'first' | 'last'
  >('last');
  const [announcement, setAnnouncement] = useState('');
  const boxes = layoutBoxes(tree);
  const groupLabel = (box: (typeof boxes)[number], index: number) =>
    box.widgets.length === 0
      ? t('layoutEditor.emptyGroupName', { index: index + 1 })
      : t('layoutEditor.groupName', {
          index: index + 1,
          widgets: box.widgets
            .map((widget) => getWidgetLabel(widget, availableWidgets))
            .join(', '),
        });
  const used = getUsedWidgetIds(tree);
  const sources = [
    ...boxes.flatMap((box, index) => [
      {
        key: `box-${box.id}`,
        label: groupLabel(box, index),
        boxId: box.id,
        widgetIndex: undefined as number | undefined,
        widgetId: undefined as string | undefined,
      },
      ...box.widgets.map((widget, widgetIndex) => ({
        key: `item-${box.id}-${widget}`,
        label: t('layoutEditor.itemInGroup', {
          widget: getWidgetLabel(widget, availableWidgets),
          index: index + 1,
        }),
        boxId: box.id,
        widgetIndex,
        widgetId: undefined as string | undefined,
      })),
    ]),
    ...availableWidgets
      .filter((widget) => !used.includes(widget.id))
      .map((widget) => ({
        key: `new-${widget.id}`,
        label: t('layoutEditor.availableItem', { label: widget.label }),
        widgetId: widget.id,
        boxId: undefined as string | undefined,
        widgetIndex: undefined as number | undefined,
      })),
  ];
  const source =
    sources.find((item) => item.key === sourceKey) ??
    sources.find((item) => item.widgetId) ??
    sources.find((item) => item.widgetIndex !== undefined) ??
    sources[0];
  const targets = boxes.filter(
    (box) => source?.boxId !== box.id || source.widgetIndex !== undefined
  );
  const target = targets.find((box) => box.id === targetKey) ?? targets[0];
  const sameSingle =
    target?.id === source?.boxId && target?.widgets.length === 1;
  const effectivePlacement =
    sameSingle && !['first', 'last'].includes(placement) ? 'last' : placement;
  return (
    <details className="rounded-md border border-slate-700 p-3">
      <summary className="min-h-9 cursor-pointer text-sm text-slate-300">
        {t('layoutEditor.arrangeWithoutDragging')}
      </summary>
      <div className="mt-3 grid grid-cols-2 items-end gap-3">
        <label
          htmlFor={`${id}-source`}
          className="flex min-w-0 flex-col gap-1 text-sm text-slate-300"
        >
          {t('layoutEditor.item')}
          <select
            id={`${id}-source`}
            value={source?.key ?? ''}
            onChange={(event) => setSourceKey(event.target.value)}
            className="settings-field w-full"
          >
            {sources.map((item) => (
              <option key={item.key} value={item.key}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <label
          htmlFor={`${id}-target`}
          className="flex min-w-0 flex-col gap-1 text-sm text-slate-300"
        >
          {t('layoutEditor.destinationGroup')}
          <select
            id={`${id}-target`}
            value={target?.id ?? ''}
            onChange={(event) => setTargetKey(event.target.value)}
            className="settings-field w-full"
            disabled={!target}
          >
            {!target && (
              <option value="">{t('layoutEditor.chooseIndividualItem')}</option>
            )}
            {targets.map((box) => (
              <option key={box.id} value={box.id}>
                {groupLabel(box, boxes.indexOf(box))}
              </option>
            ))}
          </select>
        </label>
        <label
          htmlFor={`${id}-placement`}
          className="flex min-w-0 flex-col gap-1 text-sm text-slate-300"
        >
          {t('layoutEditor.placement')}
          <select
            id={`${id}-placement`}
            value={effectivePlacement}
            onChange={(event) =>
              setPlacement(event.target.value as typeof placement)
            }
            className="settings-field w-full"
          >
            <option value="first">{t('layoutEditor.firstInGroup')}</option>
            <option value="last">{t('layoutEditor.lastInGroup')}</option>
            {!sameSingle && (
              <>
                <option value="top">{t('layoutEditor.newGroupAbove')}</option>
                <option value="bottom">
                  {t('layoutEditor.newGroupBelow')}
                </option>
                <option value="left">{t('layoutEditor.newGroupLeft')}</option>
                <option value="right">{t('layoutEditor.newGroupRight')}</option>
              </>
            )}
          </select>
        </label>
        <button
          type="button"
          className="settings-button"
          disabled={!source || !target}
          onClick={() => {
            if (!source || !target) return;
            onChange(
              arrangeLayoutItem(tree, source, target.id, effectivePlacement)
            );
            setAnnouncement(
              t(MOVED_TEXT[effectivePlacement], {
                label: source.label,
                target: groupLabel(target, boxes.indexOf(target)),
              })
            );
          }}
        >
          {t('layoutEditor.applyArrangement')}
        </button>
      </div>
      <p role="status" className="mt-2 text-sm text-slate-400">
        {announcement}
      </p>
    </details>
  );
};

export const LayoutVisualizer = ({
  tree,
  onChange,
  availableWidgets,
  resizable = false,
}: {
  tree: LayoutNode;
  onChange: (newTree: LayoutNode) => void;
  availableWidgets: { id: string; label: string }[];
  resizable?: boolean | 'columns';
}) => {
  const t = useT('settings');
  const [resizePreview, setResizePreview] = useState<{
    source: LayoutNode;
    tree: LayoutNode;
  } | null>(null);
  const dragSource = useRef<LayoutNode | null>(null);
  const handleResize: ResizeHandler = (phase, splitId, pairIds, weights) => {
    if (phase === 'start') {
      dragSource.current = tree;
      return;
    }
    const stale = phase !== 'set' && dragSource.current !== tree;
    const saved =
      typeof weights === 'function'
        ? siblingWeights(tree, splitId, pairIds)
        : null;
    const resolved =
      typeof weights === 'function'
        ? saved && weights(saved[0], saved[0] + saved[1])
        : weights;
    const next =
      !stale && resolved
        ? setSiblingWeights(tree, splitId, pairIds, resolved)
        : null;
    if (phase === 'preview' && next) {
      setResizePreview({ source: tree, tree: next });
      return;
    }
    if (phase !== 'set') dragSource.current = null;
    setResizePreview(null);
    if ((phase === 'commit' || phase === 'set') && next) onChange(next);
  };
  const [dragState, setDragState] = useState<DragState>({
    draggedNode: null,
    targetId: null,
    dropZone: null,
    sourceBoxId: null,
    widgetIdx: null,
    targetWidgetIdx: null,
  });

  const usedWidgetIds = getUsedWidgetIds(tree);
  const unusedWidgets = availableWidgets.filter(
    (w) => !usedWidgetIds.includes(w.id)
  );

  const handleDragStart = (
    e: React.DragEvent,
    node: LayoutNode,
    sourceBoxId?: string,
    widgetIdx?: number
  ) => {
    e.dataTransfer.effectAllowed = 'move';
    setDragState((prev) => ({
      ...prev,
      draggedNode: node,
      sourceBoxId: sourceBoxId || null,
      widgetIdx: widgetIdx !== undefined ? widgetIdx : null,
    }));
  };

  const handleDragOver = (
    e: React.DragEvent,
    node: LayoutNode,
    widgetIdx?: number,
    isAfter?: boolean
  ) => {
    e.preventDefault();
    e.stopPropagation();
    if (!node.id) {
      setDragState((prev) => ({
        ...prev,
        targetId: null,
        dropZone: null,
        targetWidgetIdx: null,
      }));
      return;
    }

    // If we are over a widget, we ONLY want to reorder (center)
    if (widgetIdx !== undefined) {
      setDragState((prev) => ({
        ...prev,
        targetId: node.id,
        dropZone: 'center',
        targetWidgetIdx: isAfter ? widgetIdx + 1 : widgetIdx,
      }));
      return;
    }

    // Only allow split zones if we are NOT over a widget
    if (!dragState.draggedNode || dragState.draggedNode.id === node.id) return;

    const zone = calculateDropZone(e, e.currentTarget as HTMLElement);
    setDragState((prev) => ({
      ...prev,
      targetId: node.id,
      dropZone: zone,
      targetWidgetIdx: null,
    }));
  };

  const handleDrop = (e: React.DragEvent, targetNode: LayoutNode) => {
    e.preventDefault();
    e.stopPropagation();
    const { draggedNode, dropZone, sourceBoxId, widgetIdx, targetWidgetIdx } =
      dragState;

    // Reset early
    setDragState({
      draggedNode: null,
      targetId: null,
      dropZone: null,
      sourceBoxId: null,
      widgetIdx: null,
      targetWidgetIdx: null,
    });

    if (!draggedNode || !dropZone) return;
    if (draggedNode.id === targetNode.id && sourceBoxId === null) return;

    let currentTree: LayoutNode | null = tree;

    // Special case: Merge widget into box with specific position (either move or new)
    if (
      dropZone === 'center' &&
      targetNode.type === 'box' &&
      (draggedNode as LayoutNode & { type: 'box' }).widgets?.length === 1
    ) {
      const sourceWidgetId = (draggedNode as LayoutNode & { type: 'box' })
        .widgets[0];
      const updateTarget = (node: LayoutNode): LayoutNode => {
        if (node.id === targetNode.id && node.type === 'box') {
          const nextWidgets = [...node.widgets];
          let adjustedIdx = targetWidgetIdx ?? nextWidgets.length;

          if (sourceBoxId !== null && sourceBoxId === targetNode.id) {
            const currentIdx = nextWidgets.indexOf(sourceWidgetId);
            if (currentIdx !== -1) {
              nextWidgets.splice(currentIdx, 1);
              if (adjustedIdx > currentIdx) adjustedIdx--;
            }
          }

          if (!nextWidgets.includes(sourceWidgetId)) {
            nextWidgets.splice(adjustedIdx, 0, sourceWidgetId);
          }
          return { ...node, widgets: nextWidgets };
        }
        if (node.type === 'split')
          return { ...node, children: node.children.map(updateTarget) };
        return node;
      };

      let workingTree = tree;
      if (
        sourceBoxId !== null &&
        widgetIdx !== null &&
        sourceBoxId !== targetNode.id
      ) {
        const updateSource = (node: LayoutNode): LayoutNode | null => {
          if (node.id === sourceBoxId && node.type === 'box') {
            const nextWidgets = [...node.widgets];
            nextWidgets.splice(widgetIdx, 1);
            if (nextWidgets.length === 0) return null;
            return { ...node, widgets: nextWidgets };
          }
          if (node.type === 'split') {
            const children = node.children
              .map(updateSource)
              .filter(Boolean) as LayoutNode[];
            if (children.length === 0) return null;
            if (children.length === 1) return children[0];
            return { ...node, children };
          }
          return node;
        };
        workingTree = updateSource(tree) || tree;
      }

      onChange(updateTarget(workingTree));
      return;
    }

    // 1. If it's a widget move (not merge already handled), remove it from source
    if (sourceBoxId !== null && widgetIdx !== null) {
      const updateSource = (node: LayoutNode): LayoutNode | null => {
        if (node.id === sourceBoxId && node.type === 'box') {
          const nextWidgets = [...node.widgets];
          nextWidgets.splice(widgetIdx, 1);
          if (nextWidgets.length === 0) return null;
          return { ...node, widgets: nextWidgets };
        }
        if (node.type === 'split') {
          const children = node.children
            .map(updateSource)
            .filter(Boolean) as LayoutNode[];
          if (children.length === 0) return null;
          if (children.length === 1) return children[0];
          return { ...node, children };
        }
        return node;
      };
      currentTree = updateSource(tree);
    }

    // Apply drop logic (Splits)
    const newTree = updateTree(currentTree, draggedNode, targetNode, dropZone);
    if (newTree) onChange(newTree);
  };

  // Actions
  const handleRemoveBox = (boxId: string) => {
    const removeNode = (node: LayoutNode): LayoutNode | null => {
      if (node.id === boxId) return null;
      if (node.type === 'split') {
        const newChildren = node.children
          .map(removeNode)
          .filter(Boolean) as LayoutNode[];
        if (newChildren.length === 0) return null;
        if (newChildren.length === 1) return newChildren[0];
        return { ...node, children: newChildren };
      }
      return node;
    };
    const newTree = removeNode(tree);
    if (newTree) onChange(newTree);
  };

  const handleRemoveWidgetFromBox = (boxId: string, widgetIndex: number) => {
    const updateBox = (node: LayoutNode): LayoutNode | null => {
      if (node.type === 'box' && node.id === boxId) {
        const newWidgets = [...node.widgets];
        newWidgets.splice(widgetIndex, 1);
        if (newWidgets.length === 0) return null; // Remove Box if empty
        return { ...node, widgets: newWidgets };
      }
      if (node.type === 'split') {
        const newChildren = node.children
          .map(updateBox)
          .filter(Boolean) as LayoutNode[];
        if (newChildren.length === 0) return null;
        if (newChildren.length === 1) return newChildren[0];
        return { ...node, children: newChildren };
      }
      return node;
    };
    const newTree = updateBox(tree);
    if (newTree) onChange(newTree);
  };

  return (
    <div className="@container/layout-editor space-y-4">
      <div className="flex min-h-[450px] flex-col gap-4 @[40rem]/layout-editor:h-[450px] @[40rem]/layout-editor:flex-row">
        <div
          data-layout-editor
          className="min-h-[300px] shrink-0 flex-1 bg-slate-900 border border-slate-700 rounded overflow-hidden flex flex-col @[40rem]/layout-editor:min-h-0 @[40rem]/layout-editor:shrink"
        >
          <div className="flex-1 flex p-2 overflow-hidden relative">
            <RecursiveRenderer
              node={resizePreview?.source === tree ? resizePreview.tree : tree}
              onDragStart={handleDragStart}
              onDragOver={handleDragOver}
              onDrop={handleDrop}
              onRemoveBox={handleRemoveBox}
              onRemoveWidgetFromBox={handleRemoveWidgetFromBox}
              dragState={dragState}
              availableWidgets={availableWidgets}
              onResize={resizable ? handleResize : undefined}
              resizeColumnsOnly={resizable === 'columns'}
            />
          </div>
          <div className="p-2 bg-slate-800 text-xs text-slate-400 border-t border-slate-700 flex justify-between items-center">
            <span>
              {resizable === 'columns'
                ? t('layoutEditor.help.resizeColumns')
                : resizable
                  ? t('layoutEditor.help.resizeGroups')
                  : t('layoutEditor.help.default')}
            </span>
          </div>
        </div>

        <div
          data-layout-pool
          className={`max-h-60 w-full shrink-0 bg-slate-800 border box-border rounded p-3 flex flex-col gap-3 overflow-y-auto transition-colors @[40rem]/layout-editor:max-h-none @[40rem]/layout-editor:w-48 ${
            dragState.draggedNode
              ? 'border-red-500/50 bg-red-900/20'
              : 'border-slate-700'
          }`}
          onDragOver={(e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
          }}
          onDrop={(e) => {
            e.preventDefault();
            // 1. Dragging a specific widget from a box
            if (
              dragState.sourceBoxId !== null &&
              dragState.widgetIdx !== null
            ) {
              handleRemoveWidgetFromBox(
                dragState.sourceBoxId,
                dragState.widgetIdx
              );
            }
            // 2. Dragging an entire box from the layout (sourceBoxId is null for box drags)
            // We check if it is in the tree by trying to remove it
            else if (
              dragState.draggedNode &&
              dragState.draggedNode.id &&
              dragState.sourceBoxId === null
            ) {
              // Only remove if it's not a temporary new node from the sidebar itself
              // Sidebar drags create new IDs, so removing them won't affect the tree, which is fine.
              // But we want to ensure we don't error out.
              handleRemoveBox(dragState.draggedNode.id);
            }

            // Reset drag state
            setDragState({
              draggedNode: null,
              targetId: null,
              dropZone: null,
              sourceBoxId: null,
              widgetIdx: null,
              targetWidgetIdx: null,
            });
          }}
        >
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-medium text-slate-300">
              {t('layoutEditor.availableWidgets')}
            </h4>
            {dragState.draggedNode && (
              <TrashIcon className="text-red-400 animate-pulse" weight="fill" />
            )}
          </div>
          <div className="flex flex-col gap-2">
            {unusedWidgets.map((widget) => (
              <div
                key={widget.id}
                draggable
                onDragStart={(e) => {
                  handleDragStart(e, {
                    id: generateId(),
                    type: 'box',
                    widgets: [widget.id],
                    direction: 'col',
                    weight: 1,
                  });
                }}
                className="bg-slate-700 hover:bg-settings-hover border border-settings-boundary min-h-9 p-2 rounded text-sm text-slate-200 cursor-grab active:cursor-grabbing flex items-center gap-2"
              >
                <DotsSixVerticalIcon className="text-slate-400" />
                {widget.label}
              </div>
            ))}
            {unusedWidgets.length === 0 && (
              <span className="text-xs text-slate-500 italic">
                {t('layoutEditor.allWidgetsUsed')}
              </span>
            )}
          </div>

          {dragState.draggedNode && (
            <div className="mt-auto p-4 border-2 border-dashed border-red-500/30 rounded-lg flex flex-col items-center justify-center text-red-300 gap-2 bg-slate-900/50">
              <TrashIcon size={24} />
              <span className="text-xs font-medium">
                {t('layoutEditor.dropToRemove')}
              </span>
            </div>
          )}
        </div>
      </div>
      <LayoutArrangementControls
        tree={tree}
        onChange={onChange}
        availableWidgets={availableWidgets}
      />
    </div>
  );
};
