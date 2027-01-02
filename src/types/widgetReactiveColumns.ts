/** Read Hide when empty preferences from an older or imported dashboard. */
export const normalizeReactiveColumns = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((id): id is string => typeof id === 'string')
    : [];
