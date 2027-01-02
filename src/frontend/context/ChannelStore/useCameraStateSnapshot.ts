import type { CameraStateSnapshot } from '@irdashies/types';
import {
  useChannelSelector,
  type ChannelSelectorOptions,
} from './useChannelSnapshot';

export const cameraStateSelectors = {
  carIdx: (snapshot: CameraStateSnapshot) => snapshot.carIdx,
  groupNum: (snapshot: CameraStateSnapshot) => snapshot.groupNum,
  cameraNum: (snapshot: CameraStateSnapshot) => snapshot.cameraNum,
} as const;

export const useCameraStateSelector = <Selected>(
  selector: (snapshot: CameraStateSnapshot) => Selected,
  options: ChannelSelectorOptions<Selected> = {}
) => useChannelSelector('camera.state', selector, options);
