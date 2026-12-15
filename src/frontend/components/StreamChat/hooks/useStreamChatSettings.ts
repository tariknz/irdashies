import {
  deepMergeConfig,
  getWidgetDefaultConfig,
  type StreamChatConfig,
  type StreamChatWidgetSettings,
} from '@irdashies/types';
import { useWidgetOfType } from '@irdashies/domain/widgetInstance';

const DEFAULT_CONFIG = getWidgetDefaultConfig('streamchat');

export const useStreamChatSettings = (): StreamChatWidgetSettings => {
  const widgetInstance = useWidgetOfType('streamchat');

  const saved = widgetInstance;

  if (saved && typeof saved === 'object') {
    return {
      enabled: saved.enabled ?? false,
      config: deepMergeConfig(
        DEFAULT_CONFIG as unknown as Record<string, unknown>,
        saved.config
      ) as unknown as StreamChatConfig,
    };
  }

  return { enabled: false, config: DEFAULT_CONFIG };
};
