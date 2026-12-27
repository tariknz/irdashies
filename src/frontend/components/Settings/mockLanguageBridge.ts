import type { LanguageBridge, LanguageState } from '@irdashies/types';

/** Keeps the choices in memory, for specs and stories. */
export function mockLanguageBridge(
  initial: Partial<LanguageState> = {}
): LanguageBridge {
  const listeners = new Set<(state: LanguageState) => void>();
  let state: LanguageState = {
    preference: { app: null, overlay: null },
    app: 'en',
    overlay: 'en',
    saveFailed: false,
    ...initial,
  };
  return {
    get: async () => state,
    set: async (change) => {
      const preference = { ...state.preference, ...change };
      const app = preference.app ?? 'en';
      state = {
        preference,
        app,
        overlay: preference.overlay ?? app,
        saveFailed: false,
      };
      listeners.forEach((listener) => listener(state));
      return state;
    },
    onChanged: (listener) => {
      listeners.add(listener);
      listener(state);
      return () => listeners.delete(listener);
    },
  };
}
