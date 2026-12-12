import { usePitLapStoreUpdater } from '@irdashies/context';
import { useEnabledWidgetConfigs } from '@irdashies/domain/widgetInstance';

export const PitLapUpdater = () => {
  const standings = useEnabledWidgetConfigs('standings');
  const relative = useEnabledWidgetConfigs('relative');
  const battle = useEnabledWidgetConfigs('battle');
  const enabled =
    standings.some((config) => config?.pitStatus?.enabled) ||
    relative.some((config) => config?.pitStatus?.enabled) ||
    battle.some((config) => config?.stint?.enabled);
  usePitLapStoreUpdater(enabled);
  return null;
};
