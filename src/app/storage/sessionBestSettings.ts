import { getWidgetDefaultConfig, type DashboardLayout } from '@irdashies/types';
import { getCurrentProfileId, getDashboard } from './dashboards';
import { onDashboardUpdated } from './dashboardEvents';

const DEFAULT_MAX_DRIVERS =
  getWidgetDefaultConfig('laptrace').sessionBestMaxDrivers;

export const sessionBestMaxDriversOf = (
  dashboard: DashboardLayout | null | undefined
): number => {
  const saved: unknown = dashboard?.widgets.find(
    (widget) => widget.id === 'laptrace'
  )?.config?.sessionBestMaxDrivers;
  return typeof saved === 'number' && Number.isFinite(saved) && saved > 0
    ? saved
    : DEFAULT_MAX_DRIVERS;
};

let cached: number | null = null;

export const getSessionBestMaxDrivers = (): number => {
  if (cached === null) {
    cached = sessionBestMaxDriversOf(getDashboard(getCurrentProfileId()));
    onDashboardUpdated((dashboard) => {
      cached = sessionBestMaxDriversOf(dashboard);
    });
  }
  return cached;
};
