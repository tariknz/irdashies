import { useCallback, useLayoutEffect, useRef } from 'react';

interface Position {
  element: HTMLElement;
  x: number;
  y: number;
}

// Measure only on a move. Relative coordinates ignore focus scrolling and
// include any unfinished movement when a user quickly changes direction.
function measure(element: HTMLElement): Position {
  const rect = element.getBoundingClientRect();
  const parent = element.offsetParent?.getBoundingClientRect();
  return {
    element,
    x: rect.left - (parent?.left ?? 0),
    y: rect.top - (parent?.top ?? 0),
  };
}

export function highlightMove(element?: HTMLElement) {
  const accent = {
    backgroundColor:
      'color-mix(in srgb, var(--color-accent-400) 18%, var(--color-settings-page))',
    boxShadow: 'inset 3px 0 var(--color-accent-400)',
  };
  element?.animate?.(
    [
      accent,
      { ...accent, offset: 0.3 },
      { backgroundColor: 'transparent', boxShadow: 'inset 3px 0 transparent' },
    ],
    { id: 'reorder-highlight', duration: 750 }
  );
}

export function useReorderAnimation() {
  const pending = useRef<{
    positions: Position[];
    active?: HTMLElement;
  } | null>(null);

  useLayoutEffect(() => {
    const move = pending.current;
    if (!move) return;
    pending.current = null;
    const offsets = move.positions
      .filter(({ element }) => element.isConnected)
      .map(({ element, x, y }) => {
        const next = measure(element);
        return { element, dx: x - next.x, dy: y - next.y };
      });
    for (const { element, dx, dy } of offsets) {
      if (!dx && !dy) continue;
      const layer = element === move.active ? { zIndex: 2 } : {};
      element.animate?.(
        [
          { ...layer, transform: `translate(${dx}px, ${dy}px)` },
          { ...layer, transform: 'none' },
        ],
        { id: 'reorder', duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' }
      );
    }
    highlightMove(move.active);
  });

  return useCallback(
    (
      elements: Iterable<HTMLElement>,
      active?: HTMLElement,
      placeholder?: HTMLElement
    ) => {
      const reduced = window.matchMedia?.(
        '(prefers-reduced-motion: reduce)'
      ).matches;
      const positions = reduced
        ? []
        : Array.from(elements)
            .filter((element) => element !== placeholder)
            .map(measure);
      for (const { element } of positions) {
        element
          .getAnimations?.()
          .find((animation) => animation.id === 'reorder')
          ?.cancel();
      }
      pending.current = { positions, active };
    },
    []
  );
}
