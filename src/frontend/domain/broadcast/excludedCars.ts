import type { Standings } from '@irdashies/domain';
import type { Driver, ExcludedCar, SessionResults } from '@irdashies/types';

export const EMPTY_EXCLUDED_IDXS: ReadonlySet<number> = new Set<number>();

export const excludedCarKey = (car: {
  carId: number;
  model?: string;
}): string => (car.model ? `${car.carId}:${car.model}` : `${car.carId}`);

export const driverCarKey = (
  driver: Pick<Driver, 'CarID' | 'CarModel'>
): string =>
  excludedCarKey({ carId: driver.CarID, model: driver.CarModel || undefined });

export const sanitizeExcludedCars = (value: unknown): ExcludedCar[] => {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const cars: ExcludedCar[] = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue;
    const { carId, name, model } = entry as {
      carId?: unknown;
      name?: unknown;
      model?: unknown;
    };
    if (typeof carId !== 'number' || !Number.isInteger(carId)) continue;
    if (typeof name !== 'string') continue;
    const car: ExcludedCar =
      typeof model === 'string' && model
        ? { carId, name, model }
        : { carId, name };
    const key = excludedCarKey(car);
    if (seen.has(key)) continue;
    seen.add(key);
    cars.push(car);
  }
  return cars;
};

export const excludedCarsKey = (cars: readonly ExcludedCar[]): string =>
  cars.map(excludedCarKey).sort().join('|');

export const isExcludedDriver = (
  driver: Pick<Driver, 'CarID' | 'CarModel'>,
  car: ExcludedCar
): boolean =>
  driver.CarID === car.carId &&
  (car.model === undefined || car.model === driver.CarModel);

export const excludedCarIdxs = (
  drivers: readonly Driver[] | undefined,
  excluded: readonly ExcludedCar[]
): ReadonlySet<number> => {
  if (!drivers?.length || excluded.length === 0) return EMPTY_EXCLUDED_IDXS;
  const idxs = new Set<number>();
  for (const driver of drivers) {
    if (excluded.some((car) => isExcludedDriver(driver, car))) {
      idxs.add(driver.CarIdx);
    }
  }
  return idxs.size > 0 ? idxs : EMPTY_EXCLUDED_IDXS;
};

export const withoutExcluded = <
  T extends { CarIdx: number; Position: number; ClassPosition: number },
>(
  results: readonly T[],
  excludedIdxs: ReadonlySet<number>,
  classOf: (carIdx: number) => number | undefined
): T[] => {
  const classCounts = new Map<number | undefined, number>();
  return results
    .filter((result) => !excludedIdxs.has(result.CarIdx))
    .map((result, index) => {
      if (result.ClassPosition < 0) return { ...result, Position: index + 1 };
      const classId = classOf(result.CarIdx);
      const classPosition = classCounts.get(classId) ?? 0;
      classCounts.set(classId, classPosition + 1);
      return { ...result, Position: index + 1, ClassPosition: classPosition };
    });
};

export const competitorsOnly = (
  results: SessionResults[] | undefined,
  excludedIdxs: ReadonlySet<number> | undefined,
  drivers: readonly Driver[] | undefined
): SessionResults[] | undefined => {
  if (!results || !excludedIdxs?.size) return results;
  const classByCarIdx = new Map(
    (drivers ?? []).map((driver) => [driver.CarIdx, driver.CarClassID])
  );
  return withoutExcluded(results, excludedIdxs, (carIdx) =>
    classByCarIdx.get(carIdx)
  );
};

export const reRankClassPositions = (
  grouped: [string, Standings[]][]
): [string, Standings[]][] =>
  grouped.map(([classId, classStandings]) => {
    let rank = 0;
    return [
      classId,
      classStandings.map((standing) => {
        if ((standing.classPosition ?? 0) < 1) return standing;
        rank += 1;
        return standing.classPosition === rank
          ? standing
          : { ...standing, classPosition: rank };
      }),
    ];
  });

export const excludedStandings = (rows: readonly Standings[]): Standings[] =>
  rows.map((row) => ({
    ...row,
    position: undefined,
    classPosition: undefined,
    delta: undefined,
    hasFastestTime: false,
    lastTimeState:
      row.lastTimeState === 'session-fastest'
        ? 'personal-best'
        : row.lastTimeState,
  }));
