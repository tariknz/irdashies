import { usePushToPassStoreUpdater } from '@irdashies/context';
import { useWidgetConfigsOfType } from '@irdashies/domain/widgetInstance';

export const PushToPassUpdater = () => {
  const standings = useWidgetConfigsOfType('standings');
  const relative = useWidgetConfigsOfType('relative');
  const enabled =
    standings.some((config) => config?.pushToPass?.enabled) ||
    relative.some((config) => config?.pushToPass?.enabled);
  usePushToPassStoreUpdater(enabled);
  return null;
};
