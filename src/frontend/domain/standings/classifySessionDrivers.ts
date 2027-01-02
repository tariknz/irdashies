import type { Driver, SessionResults } from '@irdashies/types';

interface ClassifiedDriver {
  driver: Driver;
  result?: SessionResults;
  position: number;
  classPosition: number;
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
  {
    sessionType,
    resultsPositions,
  }: { sessionType?: string; resultsPositions?: SessionResults[] },
  sessionDrivers?: Driver[],
  qualifyingResults?: SessionResults[],
  excludedCarIdxs?: ReadonlySet<number>
) => {
  const drivers = sessionDrivers ?? [];
  const usesQualifyingResults =
    sessionType === 'Race' ||
    sessionType === 'Lone Qualify' ||
    sessionType === 'Private Qualify' ||
    sessionType === 'Open Qualify';
  const results =
    Array.isArray(resultsPositions) && resultsPositions.length
      ? resultsPositions
      : usesQualifyingResults && Array.isArray(qualifyingResults)
        ? qualifyingResults
        : [];
  const driversByCarIdx = new Map(
    drivers.map((driver) => [driver.CarIdx, driver])
  );
  const classification = new Map<number, ClassifiedDriver>();
  const lastClassPosition = new Map<number, number>();
  const unrankedResults = new Map<number, SessionResults>();
  let lastOverallPosition = results.length;
  for (const result of results) {
    if (
      Number.isInteger(result.Position) &&
      result.Position > lastOverallPosition
    ) {
      lastOverallPosition = result.Position;
    }
    const driver = driversByCarIdx.get(result.CarIdx);
    if (!driver) continue;
    if (!Number.isInteger(result.ClassPosition) || result.ClassPosition < 0) {
      unrankedResults.set(driver.CarIdx, result);
      continue;
    }
    const classPosition = result.ClassPosition + 1;
    classification.set(driver.CarIdx, {
      driver,
      result,
      position: result.Position,
      classPosition,
    });
    lastClassPosition.set(
      driver.CarClassID,
      Math.max(lastClassPosition.get(driver.CarClassID) ?? 0, classPosition)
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
    const result = unrankedResults.get(driver.CarIdx);
    const classPosition = (lastClassPosition.get(driver.CarClassID) ?? 0) + 1;
    lastClassPosition.set(driver.CarClassID, classPosition);
    classification.set(driver.CarIdx, {
      driver,
      result,
      position: result ? result.Position : ++lastOverallPosition,
      classPosition,
    });
  }
  return classification;
};
