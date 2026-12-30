import {
  availableLanguages,
  type Language,
} from '@irdashies/shared/i18n/languages';

/**
 * The order of the language menu: move a line to change it. A language that
 * is not here comes after these, by name.
 */
export const LANGUAGE_ORDER: readonly string[] = [
  'en', // English
  'en-GB', // English (UK)
  'zh-CN', // Simplified Chinese
  'es', // Spanish
  'pt-BR', // Portuguese (Brazil)
  'pt-PT', // Portuguese (Portugal)
  'ko', // Korean
  'de', // German
  'fr', // French
  'ru', // Russian
  'cs', // Czech
  'it', // Italian
  'pl', // Polish
  'ja', // Japanese
  'sk', // Slovak
];

export function orderLanguages(
  languages: readonly Language[],
  order: readonly string[] = LANGUAGE_ORDER
): Language[] {
  const place = ({ code }: Language) => {
    const index = order.indexOf(code);
    return index < 0 ? order.length : index;
  };
  // Those with the same place keep their order, which is by name.
  return [...languages].sort((a, b) => place(a) - place(b));
}

export const menuLanguages = orderLanguages(availableLanguages);
