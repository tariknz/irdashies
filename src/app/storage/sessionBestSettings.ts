import {
  getWidgetDefaultConfig,
  type DashboardLayout,
  type DashboardWidget,
} from '@irdashies/types';
import { getCurrentProfileId, getDashboard } from './dashboards';
import { onDashboardUpdated } from './dashboardEvents';

const DEFAULT_MAX_DRIVERS =
  getWidgetDefaultConfig('laptrace').sessionBestMaxDrivers;

const readsSessionBest = (widget: DashboardWidget) =>
  widget.id === 'laptrace' ||
  (widget.enabled &&
    widget.type === 'laptrace' &&
    widget.config?.referenceSource === 'session');

export const sessionBestMaxDriversOf = (
  dashboard: DashboardLayout | null | undefined
): number => {
  const saved = (dashboard?.widgets ?? [])
    .filter(readsSessionBest)
    .map((widget) => widget.config?.sessionBestMaxDrivers)
    .filter(
      (value): value is number =>
        typeof value === 'number' && Number.isFinite(value) && value > 0
    );
  return saved.length > 0 ? Math.max(...saved) : DEFAULT_MAX_DRIVERS;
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
