import { type ReactNode } from 'react';
import { useDashboard } from '@irdashies/context';
import { useSiteT } from '../i18n/siteLanguage';

interface DashboardReadyProps {
  children: ReactNode;
}

export function DashboardReady({ children }: DashboardReadyProps) {
  const { currentDashboard } = useDashboard();
  const t = useSiteT();

  if (!currentDashboard) {
    return (
      <div className="flex items-center justify-center h-full">
        <p className="text-xs text-slate-500 uppercase tracking-wide font-bold">
          {t('loading')}
        </p>
      </div>
    );
  }

  return <>{children}</>;
}
