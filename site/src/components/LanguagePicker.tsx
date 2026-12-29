import { useState } from 'react';
import { CaretDown, Globe } from '@phosphor-icons/react';
import { selectableLanguages } from '@irdashies/shared/i18n/languages';
import { chooseLanguage } from '../i18n/chooseLanguage';
import { useSiteLanguage, useSiteT } from '../i18n/siteLanguage';

export function LanguagePicker() {
  const t = useSiteT();
  const language = useSiteLanguage();
  // The page changes once the texts have loaded; the choice shows at once.
  const [choice, setChoice] = useState<string>();
  return (
    <div className="absolute top-4 right-4 z-50 flex items-center rounded-sm border border-slate-700/50 bg-slate-800/80 text-slate-300 backdrop-blur-sm transition-colors hover:bg-slate-700/80 hover:text-white sm:right-32">
      <Globe size={20} className="pointer-events-none absolute left-3" />
      <select
        aria-label={t('language.label')}
        title={t('language.label')}
        value={choice ?? language}
        onChange={(event) => {
          const code = event.target.value;
          setChoice(code);
          void chooseLanguage(code).then(() =>
            setChoice((latest) => (latest === code ? undefined : latest))
          );
        }}
        className="cursor-pointer appearance-none rounded-sm bg-transparent py-2 pr-8 pl-10 text-sm font-medium"
      >
        {selectableLanguages.map(({ code, name }) => (
          <option
            key={code}
            value={code}
            lang={code}
            className="bg-slate-800 text-slate-300"
          >
            {name}
          </option>
        ))}
      </select>
      <CaretDown size={14} className="pointer-events-none absolute right-3" />
    </div>
  );
}
