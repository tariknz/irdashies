import type { ReactNode } from 'react';
import { Trans } from 'react-i18next';
import { useT } from '@irdashies/i18n';

const URL_STYLE = {
  1: <span className="select-all font-mono text-slate-300" />,
};

export const BroadcastModuleDescription = ({
  obsUrl,
  children,
}: {
  obsUrl?: string;
  children: ReactNode;
}) => {
  const t = useT('widgets/broadcast');
  return (
    <>
      {children}
      {obsUrl && (
        <span className="mt-1 block">
          <Trans
            t={t}
            i18nKey="settings.obsUrl"
            values={{ url: obsUrl }}
            components={URL_STYLE}
          />
        </span>
      )}
    </>
  );
};
