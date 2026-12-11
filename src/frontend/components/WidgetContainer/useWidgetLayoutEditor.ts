import { useCallback, useEffect, useRef, useState } from 'react';
import type { WidgetLayout } from '@irdashies/types';
import { useDragWidget } from './useDragWidget';
import { useResizeWidget } from './useResizeWidget';
import { useNudgeWidget } from './useNudgeWidget';
import type { ViewportGridSnapOptions } from './snapToViewportGrid';

interface LayoutEditorOptions {
  id: string;
  layout: WidgetLayout;
  enabled: boolean;
  onLayoutChange: (id: string, layout: WidgetLayout) => void;
  snapOptions?: ViewportGridSnapOptions;
  centerX?: number;
  arrowKeysEnabled?: boolean;
}

function sameLayout(a: WidgetLayout, b: WidgetLayout) {
  return (
    a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
  );
}

export function useWidgetLayoutEditor({
  id,
  layout,
  enabled,
  onLayoutChange,
  snapOptions,
  centerX,
  arrowKeysEnabled = false,
}: LayoutEditorOptions) {
  const [draft, setDraft] = useState<{
    base: WidgetLayout;
    next: WidgetLayout;
  } | null>(null);
  const pending = useRef<WidgetLayout | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const flush = useCallback(() => {
    clearTimeout(timer.current);
    if (pending.current) {
      const changed = pending.current;
      pending.current = null;
      onLayoutChange(id, changed);
    }
  }, [id, onLayoutChange]);

  const stage = useCallback(
    (next: WidgetLayout) => {
      setDraft({ base: layout, next });
      pending.current = next;
      clearTimeout(timer.current);
    },
    [layout]
  );

  const edit = useCallback(
    (next: WidgetLayout) => {
      stage(next);
      timer.current = setTimeout(flush, 100);
    },
    [flush, stage]
  );

  const displayedLayout = draft?.next ?? layout;
  const interaction = {
    layout: displayedLayout,
    enabled,
    onLayoutChange: edit,
    snapOptions,
  };
  const { isDragging, dragHandleProps, showCenterGuide } = useDragWidget({
    ...interaction,
    centerX,
  });
  const { isResizing, getResizeHandleProps } = useResizeWidget(interaction);
  const { isNudging } = useNudgeWidget({
    layout: displayedLayout,
    onLayoutChange: stage,
    enabled: enabled && arrowKeysEnabled,
  });
  const isInteracting = isDragging || isResizing || isNudging;

  useEffect(() => {
    if (isInteracting) return;
    flush();
    if (
      draft &&
      (sameLayout(layout, draft.next) || !sameLayout(layout, draft.base))
    ) {
      setDraft(null);
    }
  }, [isInteracting, flush, draft, layout]);

  useEffect(() => () => clearTimeout(timer.current), []);
  return {
    displayedLayout,
    isInteracting,
    dragHandleProps,
    getResizeHandleProps,
    showCenterGuide,
  };
}
