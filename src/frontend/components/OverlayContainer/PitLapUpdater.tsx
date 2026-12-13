import { usePitLapStoreUpdater } from '@irdashies/context';
import { useWidgetConfigsOfType } from '@irdashies/domain/widgetInstance';

export const PitLapUpdater = () => {
  const standings = useWidgetConfigsOfType('standings');
  const relative = useWidgetConfigsOfType('relative');
  const battle = useWidgetConfigsOfType('battle');
  const enabled =
    standings.some((config) => config?.pitStatus?.enabled) ||
    relative.some((config) => config?.pitStatus?.enabled) ||
    battle.some((config) => config?.stint?.enabled);
  usePitLapStoreUpdater(enabled);
  return null;
};
