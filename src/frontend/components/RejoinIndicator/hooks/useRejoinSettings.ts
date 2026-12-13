import type { RejoinIndicatorWidgetSettings } from '@irdashies/types';
import { useWidgetOfType } from '@irdashies/domain/widgetInstance';

const DEFAULT_CONFIG: RejoinIndicatorWidgetSettings = {
  enabled: false,
  config: {
    showAtSpeed: 30,
    careGap: 2,
    stopGap: 1,
    sessionVisibility: {
      race: true,
      loneQualify: false,
      openQualify: true,
      practice: true,
      offlineTesting: true,
    },
  },
};

export const useRejoinSettings = () => {
  const widgetInstance = useWidgetOfType('rejoin');

  const saved = widgetInstance as RejoinIndicatorWidgetSettings | undefined;

  if (saved && typeof saved === 'object') {
    // Merge saved config with defaults to support older dashboards missing keys
    return {
      enabled: saved.enabled ?? DEFAULT_CONFIG.enabled,
      config: {
        showAtSpeed:
          (saved.config as RejoinIndicatorWidgetSettings['config'])
            ?.showAtSpeed ?? DEFAULT_CONFIG.config.showAtSpeed,
        careGap:
          (saved.config as RejoinIndicatorWidgetSettings['config'])?.careGap ??
          DEFAULT_CONFIG.config.careGap,
        stopGap:
          (saved.config as RejoinIndicatorWidgetSettings['config'])?.stopGap ??
          DEFAULT_CONFIG.config.stopGap,
        sessionVisibility:
          (saved.config as RejoinIndicatorWidgetSettings['config'])
            ?.sessionVisibility ?? DEFAULT_CONFIG.config.sessionVisibility,
      },
    } as RejoinIndicatorWidgetSettings;
  }

  return DEFAULT_CONFIG;
};
