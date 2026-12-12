import { usePushToPassStoreUpdater } from '@irdashies/context';
import { useEnabledWidgetConfigs } from '@irdashies/domain/widgetInstance';

export const PushToPassUpdater = () => {
  const standings = useEnabledWidgetConfigs('standings');
  const relative = useEnabledWidgetConfigs('relative');
  const enabled =
    standings.some((config) => config?.pushToPass?.enabled) ||
    relative.some((config) => config?.pushToPass?.enabled);
  usePushToPassStoreUpdater(enabled);
  return null;
};
