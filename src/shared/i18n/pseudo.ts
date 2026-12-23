import type { Catalogue } from './translations';

/**
 * A made-up language, about 40% longer than English, that shows untranslated
 * text and overflow before a real translation exists. `XA` is the region code
 * reserved for this. It must stay out of packaged builds: refer to it only
 * behind an `import.meta.env.MODE !== 'production'` check, or from Storybook.
 */
export const PSEUDO_LANGUAGE = { code: 'en-XA', name: 'Pseudo [Þšéûðö]' };

const PLAIN = 'aAbBcCdDeEfFgGhHiIjJkKlLmMnNoOpPrRsStTuUwWyYzZ';
const ACCENTED = 'åÅƀßçÇðÐéÉƒƑĝĜĥĤîÎĵĴķĶļĻɱṀñÑöÖþÞŕŔšŠţŢûÛŵŴýÝžŽ';
const ACCENTS = new Map(
  [...PLAIN].map((letter, index) => [letter, [...ACCENTED][index]])
);

/** Placeholders, and the tags a sentence with a link or bold text uses. */
const UNTOUCHED = /(\{\{[^}]*\}\}|<\/?[\w-]+\s*\/?>)/;
const FILLER = 'one two three four five six seven eight nine ten ';

export function pseudoText(text: string, lengthen = true): string {
  const accented = text
    .split(UNTOUCHED)
    .map((part, index) =>
      // split() puts the captured separators at the odd positions.
      index % 2 ? part : [...part].map((c) => ACCENTS.get(c) ?? c).join('')
    )
    .join('');
  if (!lengthen) return accented;
  // The brackets and a space already add three characters.
  const missing = Math.max(0, Math.ceil(text.length * 0.4) - 3);
  const filler = FILLER.repeat(Math.ceil(missing / FILLER.length))
    .slice(0, missing)
    .trim();
  return `[${accented}${filler && ' '}${filler}]`;
}

/**
 * `.short` keys are accented but not lengthened: limits.json holds their real
 * translations to a length, so a longer one would report overflow that cannot
 * happen.
 */
export const pseudoCatalogue = (english: Catalogue): Catalogue =>
  Object.fromEntries(
    Object.entries(english).map(([key, text]) => [
      key,
      pseudoText(text, !/\.short(_[a-z]+)?$/.test(key)),
    ])
  );
