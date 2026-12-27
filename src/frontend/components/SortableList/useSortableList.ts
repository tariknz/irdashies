import { useState, useCallback, useRef, DragEvent } from 'react';
import { highlightMove, useReorderAnimation } from './useReorderAnimation';

export function arrayMove<T>(array: T[], from: number, to: number): T[] {
  const result = [...array];
  const [item] = result.splice(from, 1);
  result.splice(to, 0, item);
  return result;
}

interface UseSortableListOptions<T> {
  items: T[];
  onReorder: (newItems: T[]) => void;
  getItemId: (item: T) => string;
}

export interface SortableItemProps {
  isDragging: boolean;
  position: number;
  total: number;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  dragHandleProps: {
    draggable: true;
    onDragStart: (e: DragEvent<HTMLElement>) => void;
    onDragEnd: () => void;
  };
  itemProps: {
    'data-sortable-id': string;
    ref: (el: HTMLElement | null) => void;
    onDragOver: (e: DragEvent<HTMLElement>) => void;
    onDrop: (e: DragEvent<HTMLElement>) => void;
  };
}

export function useSortableList<T>({
  items,
  onReorder,
  getItemId,
}: UseSortableListOptions<T>) {
  const [drag, setDrag] = useState<{ id: string; preview: T[] } | null>(null);
  const itemRefs = useRef(new Map<string, HTMLElement>());
  const capture = useReorderAnimation();
  const displayItems = drag?.preview ?? items;

  const getItemProps = useCallback(
    (item: T): SortableItemProps => {
      const id = getItemId(item);
      const index = displayItems.findIndex((entry) => getItemId(entry) === id);
      const move = (to: number) => {
        capture(itemRefs.current.values(), itemRefs.current.get(id));
        onReorder(arrayMove(items, index, to));
      };

      return {
        isDragging: drag?.id === id,
        position: index + 1,
        total: items.length,
        onMoveUp: !drag && index > 0 ? () => move(index - 1) : undefined,
        onMoveDown:
          !drag && index >= 0 && index < items.length - 1
            ? () => move(index + 1)
            : undefined,
        dragHandleProps: {
          draggable: true,
          onDragStart: (e) => {
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', id);

            const row = itemRefs.current.get(id);
            if (row) {
              // Keep the native drag image compact even for an expanded row.
              const header =
                row.querySelector<HTMLElement>('[data-sortable-header]') ?? row;
              const rect = header.getBoundingClientRect();
              const clone = header.cloneNode(true) as HTMLElement;
              Object.assign(clone.style, {
                position: 'fixed',
                top: '-9999px',
                left: '-9999px',
                width: `${rect.width}px`,
                background: 'var(--color-settings-control)',
                borderRadius: '6px',
                boxShadow: 'inset 0 0 0 2px var(--color-accent-400)',
              });
              (row.closest('.settings-shell') ?? document.body).appendChild(
                clone
              );
              e.dataTransfer.setDragImage(
                clone,
                e.clientX - rect.left,
                e.clientY - rect.top
              );
              requestAnimationFrame(() => clone.remove());
            }
            setDrag({ id, preview: items });
          },
          onDragEnd: () => {
            if (drag) {
              capture(itemRefs.current.values());
              setDrag(null);
            }
          },
        },
        itemProps: {
          'data-sortable-id': id,
          ref: (el) => {
            if (el) itemRefs.current.set(id, el);
            else itemRefs.current.delete(id);
          },
          onDragOver: (e) => {
            if (!drag) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            if (drag.id === id) return;
            const from = drag.preview.findIndex(
              (entry) => getItemId(entry) === drag.id
            );
            if (from < 0 || index < 0) return;

            // Use the stationary drop target, not the moving content, so a
            // stationary pointer can't flip a preview back during animation.
            const rect = e.currentTarget.getBoundingClientRect();
            const middle = rect.top + rect.height / 2;
            if (from < index ? e.clientY <= middle : e.clientY >= middle)
              return;
            capture(
              itemRefs.current.values(),
              undefined,
              itemRefs.current.get(drag.id)
            );
            setDrag({
              id: drag.id,
              preview: arrayMove(drag.preview, from, index),
            });
          },
          onDrop: (e) => {
            if (!drag) return;
            e.preventDefault();
            highlightMove(itemRefs.current.get(drag.id));
            onReorder(drag.preview);
            setDrag(null);
          },
        },
      };
    },
    [items, drag, displayItems, getItemId, onReorder, capture]
  );

  return { getItemProps, displayItems, dragging: !!drag };
}
