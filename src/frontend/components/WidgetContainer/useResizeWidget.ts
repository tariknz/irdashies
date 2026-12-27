import { useState, useCallback, useRef, useEffect, PointerEvent } from 'react';
import type { WidgetLayout } from '@irdashies/types';
import {
  ViewportGridSnapOptions,
  ViewportGridSnapState,
  snapLayoutResizeToViewportGrid,
} from './snapToViewportGrid';

import {
  resizeWidgetLayout,
  type ResizeDirection,
} from '@irdashies/domain/widgetPresentation/resizeWidget';
import { roundLayout } from './roundLayout';
export type { ResizeDirection } from '@irdashies/domain/widgetPresentation/resizeWidget';

interface UseResizeWidgetOptions {
  layout: WidgetLayout;
  onLayoutChange: (layout: WidgetLayout) => void;
  enabled: boolean;
  minWidth?: number;
  minHeight?: number;
  snapOptions?: ViewportGridSnapOptions;
}

interface ResizeState {
  direction: ResizeDirection;
  startX: number;
  startY: number;
  startLayout: WidgetLayout;
}

const MIN_WIDTH = 100;
const MIN_HEIGHT = 50;

/** Provides pointer-driven resize behaviour for a widget, with optional viewport grid snapping. */
export function useResizeWidget({
  layout,
  onLayoutChange,
  enabled,
  minWidth = MIN_WIDTH,
  minHeight = MIN_HEIGHT,
  snapOptions,
}: UseResizeWidgetOptions) {
  const [isResizing, setIsResizing] = useState(false);
  const [activeDirection, setActiveDirection] =
    useState<ResizeDirection | null>(null);
  if (!enabled && isResizing) {
    setIsResizing(false);
    setActiveDirection(null);
  }
  const resizeStateRef = useRef<ResizeState | null>(null);
  const layoutRef = useRef(layout);
  const snapStateRef = useRef<ViewportGridSnapState>({});

  useEffect(() => {
    layoutRef.current = layout;
  }, [layout]);

  const handlePointerDown = useCallback(
    (direction: ResizeDirection) => (e: PointerEvent<HTMLElement>) => {
      if (!enabled) return;

      e.preventDefault();
      e.stopPropagation();

      resizeStateRef.current = {
        direction,
        startX: e.clientX,
        startY: e.clientY,
        startLayout: { ...layoutRef.current },
      };
      snapStateRef.current = {};
      setIsResizing(true);
      setActiveDirection(direction);
    },
    [enabled]
  );

  // Use window-level events for smooth resizing
  useEffect(() => {
    if (!isResizing) return;

    const handlePointerMove = (e: globalThis.PointerEvent) => {
      if (!resizeStateRef.current) return;

      const { direction, startX, startY, startLayout } = resizeStateRef.current;
      const deltaX = e.clientX - startX;
      const deltaY = e.clientY - startY;

      const newLayout = resizeWidgetLayout(
        startLayout,
        direction,
        deltaX,
        deltaY,
        minWidth,
        minHeight
      );

      const snapped = snapLayoutResizeToViewportGrid(
        newLayout,
        direction,
        { ...snapOptions, disabled: e.shiftKey },
        minWidth,
        minHeight,
        snapStateRef.current
      );

      snapStateRef.current = snapped.state;
      onLayoutChange(roundLayout(snapped.layout));
    };

    const handlePointerUp = () => {
      resizeStateRef.current = null;
      snapStateRef.current = {};
      setIsResizing(false);
      setActiveDirection(null);
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [isResizing, minWidth, minHeight, onLayoutChange, snapOptions]);

  const getResizeHandleProps = useCallback(
    (direction: ResizeDirection) => ({
      onPointerDown: handlePointerDown(direction),
      style: { cursor: enabled ? getCursor(direction) : 'default' },
    }),
    [handlePointerDown, enabled]
  );

  return {
    isResizing,
    activeDirection,
    getResizeHandleProps,
  };
}

/** Maps a resize direction to the appropriate CSS cursor string. */
function getCursor(direction: ResizeDirection): string {
  const cursors: Record<ResizeDirection, string> = {
    n: 'ns-resize',
    s: 'ns-resize',
    e: 'ew-resize',
    w: 'ew-resize',
    ne: 'nesw-resize',
    sw: 'nesw-resize',
    nw: 'nwse-resize',
    se: 'nwse-resize',
  };
  return cursors[direction];
}
