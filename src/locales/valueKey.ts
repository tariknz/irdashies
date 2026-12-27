/**
 * The part of a translation key that stands for a setting's saved value, as in
 * `manifest.speed.unit.options.km-x2f-h.label`. Keys may only hold
 * `A-Z a-z 0-9 . -`, so every other character becomes `-x<hex code>-`.
 */
export const optionValueKey = (value: string | number): string =>
  Array.from(String(value), (char) =>
    /[A-Za-z0-9.-]/.test(char)
      ? char
      : `-x${char.codePointAt(0)?.toString(16)}-`
  ).join('');

/**
 * The part of a translation key that stands for a word the simulator sends, so
 * that `Lone Qualify` reads `sessionType.loneQualify`. Capitals make no
 * difference.
 */
export const simValueKey = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+(.)?/g, (_, next: string | undefined) =>
      (next ?? '').toUpperCase()
    );
