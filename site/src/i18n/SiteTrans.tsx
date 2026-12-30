import type { ReactElement } from 'react';
import { Trans } from 'react-i18next';
import { siteLanguage, useSiteT } from './siteLanguage';

/** A page text that contains elements, such as a heading with a red word. */
export function SiteTrans({
  i18nKey,
  components,
}: {
  i18nKey: string;
  /** By the number of their tag: `1` draws `<1>…</1>`. */
  components: Record<number, ReactElement>;
}) {
  return (
    <Trans
      t={useSiteT()}
      i18n={siteLanguage.translations.i18n}
      i18nKey={i18nKey}
      components={components}
    />
  );
}

const RED = { 1: <span className="text-red-600" /> };

/** A heading whose `<1>` words are red. */
export const SiteHeading = ({ i18nKey }: { i18nKey: string }) => (
  <SiteTrans i18nKey={i18nKey} components={RED} />
);
