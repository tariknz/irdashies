import { useGeneralSettings } from '@irdashies/context';
import { FlagWidgetSettings } from '@irdashies/types';
import { useWidgetOfType } from '@irdashies/domain/widgetInstance';

export const useFlagSettings = () => {
  const widgetInstance = useWidgetOfType('flag');
  const generalSettings = useGeneralSettings();
  const saved = widgetInstance as FlagWidgetSettings | undefined;

  return {
    enabled: saved?.enabled ?? true,
    showOnlyWhenOnTrack: saved?.config?.showOnlyWhenOnTrack ?? true,
    showLabel: saved?.config?.showLabel ?? true,
    showNoFlagState: saved?.config?.showNoFlagState ?? true,
    matrixMode:
      (saved?.config?.matrixMode as '8x8' | '16x16' | 'uniform') ?? '16x16',
    animate: saved?.config?.animate ?? true,
    blinkPeriod: saved?.config?.blinkPeriod ?? 0.5,
    enableGlow: saved?.config?.enableGlow ?? true,
    doubleFlag: saved?.config?.doubleFlag ?? false,
    backgroundOpacity: saved?.config?.background?.opacity ?? 30,
    compactMode: generalSettings?.compactMode ?? 'off',
    sessionVisibility: saved?.config?.sessionVisibility ?? {
      race: true,
      loneQualify: true,
      openQualify: true,
      practice: true,
      offlineTesting: true,
    },
  };
};
