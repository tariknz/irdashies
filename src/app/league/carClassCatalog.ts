import type { Driver, Session } from '@irdashies/types';
import { iracingCarClasses } from './iracingCarClasses';

type CarClassCatalog = Readonly<
  Record<number, readonly [name: string, relativeSpeed: number] | undefined>
>;

// The session YAML reads an unquoted numeric class name as a number.
const isBlank = (value: unknown) =>
  value === null ||
  value === undefined ||
  (typeof value === 'string' && !value.trim());

const needsClass = (driver: Driver, catalog: CarClassCatalog) =>
  !driver.CarIsPaceCar &&
  !driver.IsSpectator &&
  isBlank(driver.CarClassShortName) &&
  catalog[driver.CarClassID] !== undefined;

/**
 * A saved iRacing replay keeps each car's CarClassID but blanks its class
 * name (`''`) and speed (0). Fills both back in from iRacing's class catalog,
 * so league Car class rules match the cars they matched live. Returns the
 * session itself when no car needs it: live sessions are never copied.
 */
export const fillMissingCarClasses = (
  session: Session,
  catalog: CarClassCatalog = iracingCarClasses
): Session => {
  const info = session.DriverInfo;
  const drivers = info?.Drivers;
  if (!info || !Array.isArray(drivers)) return session;
  if (!drivers.some((driver) => needsClass(driver, catalog))) return session;
  return {
    ...session,
    DriverInfo: {
      ...info,
      Drivers: drivers.map((driver) => {
        if (!needsClass(driver, catalog)) return driver;
        const [name, relativeSpeed] = catalog[driver.CarClassID] ?? [];
        return {
          ...driver,
          CarClassShortName: name ?? driver.CarClassShortName,
          ...(driver.CarClassRelSpeed > 0 || relativeSpeed === undefined
            ? {}
            : { CarClassRelSpeed: relativeSpeed }),
        };
      }),
    },
  };
};
