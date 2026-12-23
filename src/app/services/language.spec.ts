import { expect, it, vi } from 'vitest';
import {
  applyLanguagePreference,
  getLanguageState,
  mergeLanguageChange,
  onLanguageChanged,
} from './language';

const available = ['en', 'de', 'fr'];

it('resolves automatic and "same as app", and tells listeners of changes', () => {
  const listener = vi.fn();
  const unsubscribe = onLanguageChanged(listener);
  const automatic = { app: null, overlay: null };
  expect(applyLanguagePreference(automatic, ['de-DE'], available)).toEqual({
    preference: automatic,
    app: 'de',
    overlay: 'de',
  });
  expect(listener).toHaveBeenCalledExactlyOnceWith(getLanguageState());

  // The same again is not a change.
  applyLanguagePreference({ ...automatic }, ['de-DE'], available);
  expect(listener).toHaveBeenCalledOnce();

  const mixed = { app: 'fr', overlay: 'en' };
  expect(applyLanguagePreference(mixed, ['de-DE'], available)).toMatchObject(
    mixed
  );
  expect(listener).toHaveBeenCalledTimes(2);
  // Choosing by name what automatic gave still changes the choice shown.
  applyLanguagePreference(automatic, ['fr'], available);
  applyLanguagePreference({ app: 'fr', overlay: null }, ['fr'], available);
  expect(listener).toHaveBeenCalledTimes(4);
  unsubscribe();
  applyLanguagePreference(automatic, [], available);
  expect(listener).toHaveBeenCalledTimes(4);
});

it('merges a valid change', () => {
  const current = { app: 'de', overlay: null };
  expect(mergeLanguageChange(current, { overlay: 'en' }, available)).toEqual({
    app: 'de',
    overlay: 'en',
  });
  expect(mergeLanguageChange(current, { app: null }, available)).toEqual({
    app: null,
    overlay: null,
  });
  expect(current).toEqual({ app: 'de', overlay: null });
});

it.each([
  null,
  'de',
  ['de'],
  { app: 'xx' },
  { app: '../de' },
  { app: undefined },
  { overlay: 4 },
  { language: 'de' },
  JSON.parse('{"__proto__": "de"}'),
])('rejects %j', (change) => {
  expect(() =>
    mergeLanguageChange({ app: null, overlay: null }, change, available)
  ).toThrow(TypeError);
});
