import { useDashboard } from '@irdashies/context';
import { FasterCarsFromBehindWidgetSettings } from '@irdashies/types';
import { normalizeFasterCarsDisplayOrder } from '../displayOrder';

const DEFAULT_CONFIG: FasterCarsFromBehindWidgetSettings['config'] = {
  showOnlyWhenOnTrack: false,
  distanceThreshold: -1.5,
  numberDriversBehind: 1,
  alignDriverBoxes: 'Top',
  closestDriverBox: 'Top',
  progressBarPosition: 'underRow',
  showClass: true,
  showClassPosition: true,
  showPosition: false,
  showName: true,
  removeNumbersFromName: false,
  showDistance: true,
  showBadge: true,
  badgeFormat: 'license-color-rating-bw',
  onlyShowFasterClasses: true,
  sessionVisibility: {
    race: true,
    loneQualify: false,
    openQualify: true,
    practice: true,
    offlineTesting: true,
  },
};

export const useFasterCarsSettings = () => {
  const { currentDashboard } = useDashboard();

  const settings = currentDashboard?.widgets.find(
    (widget) => widget.id === 'fastercarsfrombehind'
  )?.config;

  return {
    showOnlyWhenOnTrack:
      (settings?.showOnlyWhenOnTrack as boolean) ??
      DEFAULT_CONFIG.showOnlyWhenOnTrack,
    distanceThreshold:
      settings?.distanceThreshold ?? DEFAULT_CONFIG.distanceThreshold,
    numberDriversBehind:
      settings?.numberDriversBehind ?? DEFAULT_CONFIG.numberDriversBehind,
    alignDriverBoxes:
      settings?.alignDriverBoxes ?? DEFAULT_CONFIG.alignDriverBoxes,
    closestDriverBox:
      settings?.closestDriverBox ?? DEFAULT_CONFIG.closestDriverBox,
    progressBarPosition:
      settings?.progressBarPosition ?? DEFAULT_CONFIG.progressBarPosition,
    showClass: settings?.showClass ?? DEFAULT_CONFIG.showClass,
    showClassPosition:
      settings?.showClassPosition ?? DEFAULT_CONFIG.showClassPosition,
    showPosition: settings?.showPosition ?? DEFAULT_CONFIG.showPosition,
    showName: settings?.showName ?? DEFAULT_CONFIG.showName,
    removeNumbersFromName:
      settings?.removeNumbersFromName ?? DEFAULT_CONFIG.removeNumbersFromName,
    showDistance: settings?.showDistance ?? DEFAULT_CONFIG.showDistance,
    showBadge: settings?.showBadge ?? DEFAULT_CONFIG.showBadge,
    badgeFormat: settings?.badgeFormat ?? DEFAULT_CONFIG.badgeFormat,
    displayOrder: normalizeFasterCarsDisplayOrder(settings?.displayOrder),
    onlyShowFasterClasses:
      settings?.onlyShowFasterClasses ?? DEFAULT_CONFIG.onlyShowFasterClasses,
    sessionVisibility:
      settings?.sessionVisibility ?? DEFAULT_CONFIG.sessionVisibility,
  } as FasterCarsFromBehindWidgetSettings['config'];
};
