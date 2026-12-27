import { useDashboard } from '@irdashies/context';
import { SettingsLayout } from './SettingsLayout';
import { useT } from '@irdashies/i18n';

export const Settings = () => {
  const t = useT('settings');
  const { currentDashboard, onDashboardUpdated } = useDashboard();

  if (!currentDashboard || !onDashboardUpdated) {
    // No native title bar: keep a drag handle clear of the window controls.
    return (
      <div
        className="h-10 pr-[124px] [-webkit-app-region:drag]"
        style={{ paddingLeft: 'env(titlebar-area-x, 0px)' }}
      >
        {t('common:action.loading')}
      </div>
    );
  }

  return <SettingsLayout />;
};
