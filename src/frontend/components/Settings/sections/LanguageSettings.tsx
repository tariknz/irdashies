import { useEffect, useState } from 'react';
import type { LanguageRole, LanguageState } from '@irdashies/types';
import {
  selectableLanguages,
  type Language,
} from '@irdashies/shared/i18n/languages';
import { useT } from '@irdashies/i18n';
import logger from '@irdashies/utils/logger';

const CHOICES: readonly {
  role: LanguageRole;
  title: string;
  description: string;
  /** The choice that is saved as null. */
  unset: string;
}[] = [
  {
    role: 'app',
    title: 'general.language.app.title',
    description: 'general.language.app.description',
    unset: 'general.language.automatic',
  },
  {
    role: 'overlay',
    title: 'general.language.overlay.title',
    description: 'general.language.overlay.description',
    unset: 'general.language.sameAsApp',
  },
];

/**
 * The app and overlay language. The choices are the folders in `src/locales`,
 * each by its own name, so a user finds theirs in any language.
 */
export const LanguageSettings = ({
  languages = selectableLanguages,
}: {
  languages?: readonly Language[];
}) => {
  const t = useT('settings');
  const bridge = window.languageBridge;
  const [state, setState] = useState<LanguageState>();
  const [failed, setFailed] = useState(false);
  useEffect(() => bridge?.onChanged(setState), [bridge]);

  // A page without the app's bridge, such as the website, has no language.
  if (!bridge || !state) return null;

  const change = async (role: LanguageRole, value: string) => {
    try {
      setState(await bridge.set({ [role]: value || null }));
      setFailed(false);
    } catch (error) {
      logger.error('[Language] Could not change the language', error);
      setFailed(true);
    }
  };

  return (
    <section className="space-y-5 rounded-lg border border-slate-700 bg-slate-800/40 p-4">
      <div>
        <h3 className="text-lg font-semibold text-slate-200">
          {t('general.language.title')}
        </h3>
        <p className="mt-1 text-sm text-slate-400">
          {t('general.language.description')}
        </p>
      </div>
      {CHOICES.map(({ role, title, description, unset }) => (
        <div
          key={role}
          className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] items-center gap-x-5 gap-y-2"
        >
          <div>
            <h4
              id={`language-${role}`}
              className="text-md font-medium text-slate-200"
            >
              {t(title)}
            </h4>
            <p
              id={`language-${role}-description`}
              className="text-sm text-slate-400"
            >
              {t(description)}
            </p>
          </div>
          <select
            aria-labelledby={`language-${role}`}
            aria-describedby={`language-${role}-description`}
            value={state.preference[role] ?? ''}
            onChange={(event) => void change(role, event.target.value)}
            className="settings-field w-full"
          >
            <option value="">{t(unset)}</option>
            {languages.map(({ code, name }) => (
              <option key={code} value={code} lang={code}>
                {name}
              </option>
            ))}
          </select>
        </div>
      ))}
      {failed && (
        <p role="alert" className="text-sm text-red-300">
          {t('general.language.error')}
        </p>
      )}
      {state.saveFailed && (
        <p role="alert" className="text-sm text-amber-200">
          {t('general.language.storageError')}
        </p>
      )}
    </section>
  );
};
