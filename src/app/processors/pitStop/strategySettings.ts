import { sanitizeGantryPitStops, type DashboardLayout } from '@irdashies/types';
import type { PitStrategyConfig } from '../../../types/pitStrategy';
import defaults from '../../../types/widgets/pitstrategy';

export function strategySettings(dashboard?: DashboardLayout | null) {
  const base: PitStrategyConfig = defaults.config;
  const config = dashboard?.widgets.find((w) => w.id === 'pitstrategy')?.config;
  const limit = (v: unknown, max: number, fallback: number) =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max
      ? v
      : fallback;
  const profiles = sanitizeGantryPitStops(
    dashboard?.widgets.find((w) => w.id === 'gantry')?.config?.pitStops
  ).profiles;
  return {
    profiles: new Map(profiles.map((p) => [p.carPath, p])),
    required: Math.floor(
      limit(config?.compulsoryStops, 99, base.compulsoryStops)
    ),
    lane: limit(config?.laneLoss, 600, base.laneLoss),
    className:
      typeof config?.className === 'string' ? config.className.trim() : '',
    relative: config?.mode === 'relative',
  };
}

export async function watchStrategySettings(
  update: (settings: ReturnType<typeof strategySettings>) => void,
  signal: AbortSignal
) {
  const [{ getCurrentProfileId, getDashboardAsync }, { onDashboardUpdated }] =
    await Promise.all([
      import('../../storage/dashboards'),
      import('../../storage/dashboardEvents'),
    ]);
  if (signal.aborted) return;
  let changed = false;
  const off = onDashboardUpdated((d) => {
    changed = true;
    update(strategySettings(d));
  });
  signal.addEventListener('abort', off, { once: true });
  const dashboard = await getDashboardAsync(getCurrentProfileId());
  if (!changed && !signal.aborted) update(strategySettings(dashboard));
}
