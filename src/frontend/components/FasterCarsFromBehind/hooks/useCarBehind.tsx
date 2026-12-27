import { useMemo } from 'react';
import { useDriverRelatives, useDriverStandings } from '@irdashies/domain';
import { useFasterCarsSettings } from './useFasterCarsSettings';
import { demoable } from '@irdashies/frontend/widgetDemo/demoable';

const useLiveCarBehind = ({
  distanceThreshold,
}: {
  distanceThreshold?: number;
}) => {
  const settings = useFasterCarsSettings();
  const driversStandings = useDriverStandings();

  // Use total driver count as buffer to get all cars behind
  const allDrivers = useDriverRelatives({ buffer: driversStandings.length });

  // Find the player car (delta should be 0 for player)
  const myCar = allDrivers.find((driver) => driver.delta === 0);

  // Filter out drivers who are in the pits
  const drivers = allDrivers.filter((driver) => !driver.onPitRoad);
  // Cars behind have a negative delta, so the threshold must be negative.
  // Normalize here so the stored value's sign doesn't matter — the settings
  // slider saves a positive magnitude, while the default is negative.
  const threshold = -Math.abs(distanceThreshold ?? -3);

  const fasterCarsFromBehind = useMemo(() => {
    if (!myCar || myCar.onPitRoad) {
      return [];
    }

    // Get all cars behind the player (negative delta means behind: other - player < 0)
    const carsBehind = drivers.filter(
      (driver): driver is typeof driver & { delta: number } =>
        typeof driver.delta === 'number' &&
        Number.isFinite(driver.delta) &&
        driver.delta < 0
    );

    const filtered = carsBehind.filter((car) => {
      // Check distance threshold
      if (car.delta < threshold) return false;

      // If onlyShowFasterClasses is enabled, only show cars from faster classes
      if (settings.onlyShowFasterClasses) {
        return (
          (car.carClass?.relativeSpeed ?? 0) >
          (myCar?.carClass?.relativeSpeed ?? 0)
        );
      }

      // Otherwise show all cars (including same class)
      return true;
    });

    return filtered
      .sort((a, b) => b.delta - a.delta) // Sort by closest first (least negative delta)
      .slice(0, settings.numberDriversBehind) // Take only the configured number
      .map((car) => {
        // Keep sub-percent changes for the animated bar. Only the displayed
        // number is rounded, and the configured detection range sets the scale.
        const percent = Math.max(
          0,
          Math.min(100, (1 - Math.abs(car.delta) / Math.abs(threshold)) * 100)
        );

        return {
          carIdx: car.carIdx,
          name: car.driver?.name,
          license: car.driver?.license,
          rating: car.driver?.rating,
          lmuRating: car.driver?.lmuRating,
          isAI: car.driver?.isAI,
          distance: car.delta,
          classColor: car.carClass?.color,
          className: car.carClass?.name,
          classPosition: car.classPosition,
          percent: percent,
        };
      });
  }, [
    drivers,
    myCar,
    threshold,
    settings.numberDriversBehind,
    settings.onlyShowFasterClasses,
  ]);

  return fasterCarsFromBehind;
};

export const useCarBehind = demoable(useLiveCarBehind);
