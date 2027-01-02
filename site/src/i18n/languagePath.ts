// Also read by vite.config.mts, so it must not import app code.

/** The address of the page in a language, such as `/de/` or `/pt-br/`. */
export const languagePath = (language: string): string =>
  `/${language.toLowerCase()}/`;
