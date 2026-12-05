import type { Driver, SessionResults } from '@irdashies/types';

interface ClassifiedDriver {
  driver: Driver;
  result?: SessionResults;
  classPosition?: number;
}

const sortByCarNumber = (a: Driver, b: Driver) => {
  const numA = parseInt(a.CarNumber, 10);
  const numB = parseInt(b.CarNumber, 10);
  if (isNaN(numA) && isNaN(numB)) return a.CarNumber.localeCompare(b.CarNumber);
  if (isNaN(numA)) return 1;
  if (isNaN(numB)) return -1;
  return numA - numB;
};

export const classifySessionDrivers = (
  sessionDrivers?: Driver[],
  sessionPositions?: SessionResults[],
  qualifyingResults?: SessionResults[],
  excludedCarIdxs?: ReadonlySet<number>
) => {
  const drivers = sessionDrivers ?? [];
  const results =
    Array.isArray(sessionPositions) && sessionPositions.length
      ? sessionPositions
      : Array.isArray(qualifyingResults)
        ? qualifyingResults
        : [];
  const driversByCarIdx = new Map(
    drivers.map((driver) => [driver.CarIdx, driver])
  );
  const classification = new Map<number, ClassifiedDriver>();
  const classCounts = new Map<number, number>();
  for (const result of results) {
    const driver = driversByCarIdx.get(result.CarIdx);
    if (!driver) continue;
    classification.set(driver.CarIdx, {
      driver,
      result,
      classPosition: isFinite(result.ClassPosition)
        ? result.ClassPosition + 1
        : undefined,
    });
    classCounts.set(
      driver.CarClassID,
      (classCounts.get(driver.CarClassID) ?? 0) + 1
    );
  }

  const unclassified = drivers
    .filter(
      (driver) =>
        !driver.CarIsPaceCar &&
        !driver.IsSpectator &&
        !classification.has(driver.CarIdx) &&
        !excludedCarIdxs?.has(driver.CarIdx)
    )
    .sort(sortByCarNumber);
  for (const driver of unclassified) {
    const classPosition = (classCounts.get(driver.CarClassID) ?? 0) + 1;
    classCounts.set(driver.CarClassID, classPosition);
    classification.set(driver.CarIdx, { driver, classPosition });
  }
  return classification;
};
