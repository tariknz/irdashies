/**
 * Lato and Figtree have no Cyrillic, Lato lacks Czech and Slovak letters such
 * as č and ľ, and none of the overlay fonts has Chinese, Japanese or Korean,
 * so each names the font that takes over.
 * Noto Sans is loaded with the overlay fonts; the others come with Windows.
 *
 * theme.css sets the same fonts as `--font-script-fallback`, keyed on the
 * `lang` attribute. This is for canvas, which cannot read a CSS variable.
 * fontStack.spec.ts compares the two.
 */
export const SCRIPT_FALLBACKS: readonly {
  languages: readonly string[];
  font: string;
}[] = [
  {
    languages: ['ru', 'uk', 'be', 'bg', 'sr', 'mk', 'cs', 'sk'],
    font: 'Noto Sans',
  },
  { languages: ['zh'], font: 'Microsoft YaHei UI' },
  { languages: ['ja'], font: 'Yu Gothic UI' },
  { languages: ['ko'], font: 'Malgun Gothic' },
];

/**
 * Font families for `ctx.font` on a canvas, with the language's fallback:
 * `ctx.font = \`bold 12px ${canvasFontStack(language)}\``. In English it is
 * `Lato, sans-serif`.
 */
export function canvasFontStack(language: string, font = 'Lato'): string {
  const base = language.split('-')[0];
  const fallback = SCRIPT_FALLBACKS.find(({ languages }) =>
    languages.includes(base)
  );
  return [font, fallback && `"${fallback.font}"`, 'sans-serif']
    .filter(Boolean)
    .join(', ');
}
