/**
 * Table classes for the Grid Lines option: a faint line under every driver
 * row, so rows stay apart when the background is light or busy.
 */
export const gridLinesClass = (enabled: boolean | undefined) =>
  enabled ? '[&_td]:border-b [&_td]:border-white/10' : '';
