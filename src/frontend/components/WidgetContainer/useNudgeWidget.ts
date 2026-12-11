import { useEffect, useRef, useState } from 'react';
import type { WidgetLayout } from '@irdashies/types';

const STEP = 1;
const SHIFT_STEP = 10;

const DIRECTIONS: Partial<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

interface UseNudgeWidgetOptions {
  layout: WidgetLayout;
  onLayoutChange: (layout: WidgetLayout) => void;
  enabled: boolean;
}

export function useNudgeWidget({
  layout,
  onLayoutChange,
  enabled,
}: UseNudgeWidgetOptions) {
  const [isNudging, setIsNudging] = useState(false);
  if (!enabled && isNudging) setIsNudging(false);
  const layoutRef = useRef(layout);

  useEffect(() => {
    layoutRef.current = layout;
  }, [layout]);

  useEffect(() => {
    if (!enabled) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const direction = DIRECTIONS[e.key];
      if (!direction || e.altKey || e.ctrlKey || e.metaKey) return;
      e.preventDefault();

      const step = e.shiftKey ? SHIFT_STEP : STEP;
      const next = {
        ...layoutRef.current,
        x: layoutRef.current.x + direction[0] * step,
        y: layoutRef.current.y + direction[1] * step,
      };
      layoutRef.current = next;
      setIsNudging(true);
      onLayoutChange(next);
    };
    const handleKeyUp = (e: KeyboardEvent) => {
      if (DIRECTIONS[e.key]) setIsNudging(false);
    };
    const stopNudging = () => setIsNudging(false);

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', stopNudging);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', stopNudging);
    };
  }, [enabled, onLayoutChange]);

  return { isNudging };
}
