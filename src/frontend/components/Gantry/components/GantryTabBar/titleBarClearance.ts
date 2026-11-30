import type { CSSProperties } from 'react';

const NATIVE_TITLE_BAR_PX = 48;

export const titleBarClearance = (scale: number): CSSProperties => ({
  minHeight: `max(3rem, ${NATIVE_TITLE_BAR_PX / scale}px)`,
  paddingLeft: `calc(env(titlebar-area-x, 0px) / ${scale} + 1rem)`,
  paddingRight: `calc((100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, 100vw)) / ${scale} + 1rem)`,
});
