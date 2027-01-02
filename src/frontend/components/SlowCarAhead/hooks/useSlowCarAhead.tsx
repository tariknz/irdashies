import {
  useActiveSimulator,
  useCarIdxSpeed,
  useFocusCarIdx,
  useSessionDrivers,
  useTrackStateSelector,
  useTrackLength,
} from '@irdashies/context';
import { useCallback } from 'react';
import {
  TrackLocation,
  type Driver,
  type TrackStateSnapshot,
} from '@irdashies/types';
import { useSlowCarAheadSettings } from './useSlowCarAheadSettings';
import { demoable } from '@irdashies/frontend/widgetDemo/demoable';

const LMU_IGNORED_SURFACES: readonly number[] = [
  TrackLocation.InPitStall,
  TrackLocation.ApproachingPits,
  TrackLocation.NotInWorld,
];

interface SlowCarWarning {
  driver: Driver;
  distance: number;
  isStopped: boolean;
  isOffTrack: boolean;
}

export const getSlowCarAheadBarWidth = (
  distance: number,
  maxDistance: number
) => Math.round((1 - distance / maxDistance) * 100);

/**
 * Determines the closest slow car ahead, if one exists.
 */
const useLiveSlowCarAhead = () => {
  const trackLength = useTrackLength();
  const driverIdx = useFocusCarIdx();
  const drivers = useSessionDrivers();
  const carSpeeds = useCarIdxSpeed();
  const { slowSpeedThreshold, stoppedSpeedThreshold, maxDistance } =
    useSlowCarAheadSettings();
  const simulator = useActiveSimulator();

  const selectWarning = useCallback(
    (trackState: TrackStateSnapshot): SlowCarWarning | null => {
      if (
        drivers === undefined ||
        driverIdx === undefined ||
        trackState.privateQualifying
      ) {
        return null;
      }

      const { carIdxLapDistPct, carIdxOnPitRoad, carIdxTrackSurface } =
        trackState;
      const focusProgress = carIdxLapDistPct[driverIdx];
      const focusSpeed = carSpeeds[driverIdx];
      if (
        !Number.isFinite(focusProgress) ||
        focusProgress < 0 ||
        !Number.isFinite(focusSpeed)
      ) {
        return null;
      }

      let driver: Driver | undefined;
      let distance = Number.POSITIVE_INFINITY;
      for (const opponent of drivers) {
        const { CarIdx: carIdx } = opponent;
        const surface = carIdxTrackSurface[carIdx];
        if (
          carIdx === driverIdx ||
          opponent.CarIsPaceCar ||
          carIdxOnPitRoad[carIdx] ||
          (simulator === 'lmu' && LMU_IGNORED_SURFACES.includes(surface))
        ) {
          continue;
        }

        const speed = carSpeeds[carIdx];
        if (
          !Number.isFinite(speed) ||
          speed > slowSpeedThreshold ||
          speed + slowSpeedThreshold > focusSpeed
        ) {
          continue;
        }

        const progress = carIdxLapDistPct[carIdx];
        if (!Number.isFinite(progress) || progress < 0) {
          continue;
        }

        let relativeProgress = progress - focusProgress;
        if (relativeProgress > 0.5) {
          relativeProgress -= 1;
        } else if (relativeProgress < -0.5) {
          relativeProgress += 1;
        }

        const distanceToPlayer = relativeProgress * trackLength;
        if (
          distanceToPlayer > 0 &&
          distanceToPlayer <= maxDistance &&
          distanceToPlayer <= distance
        ) {
          driver = opponent;
          distance = distanceToPlayer;
        }
      }

      if (driver === undefined) {
        return null;
      }

      return {
        driver,
        distance,
        isStopped: carSpeeds[driver.CarIdx] <= stoppedSpeedThreshold,
        isOffTrack:
          carIdxTrackSurface[driver.CarIdx] === TrackLocation.OffTrack,
      };
    },
    [
      drivers,
      driverIdx,
      carSpeeds,
      simulator,
      trackLength,
      slowSpeedThreshold,
      stoppedSpeedThreshold,
      maxDistance,
    ]
  );

  const sameWarning = useCallback(
    (previous: SlowCarWarning | null, next: SlowCarWarning | null) =>
      previous === next ||
      (previous !== null &&
        next !== null &&
        previous.driver === next.driver &&
        previous.isStopped === next.isStopped &&
        previous.isOffTrack === next.isOffTrack &&
        Math.round(previous.distance) === Math.round(next.distance) &&
        getSlowCarAheadBarWidth(previous.distance, maxDistance) ===
          getSlowCarAheadBarWidth(next.distance, maxDistance)),
    [maxDistance]
  );

  return (
    useTrackStateSelector(selectWarning, { equality: sameWarning }) ?? null
  );
};

export const useSlowCarAhead = demoable(useLiveSlowCarAhead);
