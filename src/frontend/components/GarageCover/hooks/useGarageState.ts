import type { TrackStateSnapshot } from '@irdashies/types';
import { shallow } from 'zustand/shallow';
import { useTrackStateSelector } from '@irdashies/context';
import { demoable } from '@irdashies/frontend/widgetDemo/demoable';

export type GarageState = readonly [
  isInGarage: boolean,
  isGarageVisible: boolean,
  isOnTrack: boolean,
];

const EMPTY_GARAGE_STATE: GarageState = [false, false, false];

const selectGarageState = (snapshot: TrackStateSnapshot): GarageState =>
  [snapshot.isInGarage, snapshot.isGarageVisible, snapshot.isOnTrack] as const;

const useLiveGarageState = (): GarageState =>
  useTrackStateSelector(selectGarageState, { equality: shallow }) ??
  EMPTY_GARAGE_STATE;

export const useGarageState = demoable(useLiveGarageState);
