import { useLanguage } from './LanguageContext';

const baseOf = (language: string) => language.split('-')[0].toLowerCase();

/**
 * The locale for a date or time in the interface: the computer's own while it
 * speaks the same language, for its regional order, and the interface's
 * otherwise. English always follows the computer, as before translations.
 */
export const dateLocale = (
  language: string,
  computer: string = navigator.language
): string | undefined =>
  language === 'en' || baseOf(language) === baseOf(computer)
    ? undefined
    : language;

export const useDateLocale = (): string | undefined =>
  dateLocale(useLanguage());
