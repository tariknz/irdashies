/**
 * Table classes for the Row Separators option: a faint line under every driver
 * row, so rows stay apart when the background is light or busy. The line is
 * an inset shadow rather than a border, so it adds no height and a widget
 * sized tightly around its rows still shows the last one.
 */
export const rowSeparatorsClass = (enabled: boolean | undefined) =>
  enabled ? '[&_td]:shadow-[inset_0_-1px_0_rgb(255_255_255/0.1)]' : '';
