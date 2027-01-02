import { ReactNode } from 'react';
import { useSortableList, SortableItemProps } from './useSortableList';

interface SortableItem {
  id: string;
}

interface SortableListProps<T extends SortableItem> {
  items: T[];
  onReorder: (newItems: T[]) => void;
  renderItem: (item: T, sortableProps: SortableItemProps) => ReactNode;
}

export function SortableList<T extends SortableItem>({
  items,
  onReorder,
  renderItem,
}: SortableListProps<T>) {
  const { getItemProps, displayItems, dragging } = useSortableList({
    items,
    onReorder,
    getItemId: (item) => item.id,
  });

  return (
    <div
      className={`relative [overflow-anchor:none] ${dragging ? '[&_[data-sortable-content]]:pointer-events-none' : ''}`}
    >
      {displayItems.map((item) => renderItem(item, getItemProps(item)))}
    </div>
  );
}
