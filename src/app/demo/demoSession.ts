import type { Driver, Session } from '@irdashies/types';

export const DEMO_DISPLAY_UNITS_METRIC = 1;

const DEMO_TEAM_NAMES = [
  'Apex Racing',
  'Northstar Motorsport',
  'Pacific Coast Endurance Racing',
  'Cornerstone Esports',
  'Velocity Works',
  'Blue Flag Racing',
  'Redline Motorsport',
  'Silver Arrow Racing',
  'Gridline Engineering',
  'Summit Racing',
];

// P2P demo: carIdx 1-4 are overridden to Dallara IR18 (CarID 99) in demo session
const P2P_DEMO_CAR_IDXS = [1, 2, 3, 4];
const P2P_IR18_CAR_ID = 99;

export const DEMO_GT3_CAR_IDXS: readonly number[] = [
  20, 21, 22, 23, 24, 25, 26, 27,
];

export const DEMO_GT3_CLASS = {
  CarClassID: 2708,
  CarClassShortName: 'GT3',
  CarClassRelSpeed: 58,
  CarClassEstLapTime: 104.5,
  CarClassColor: 0x33ceff,
  CarID: 156,
  CarPath: 'mercedesamgevogt3',
  CarScreenName: 'Mercedes-AMG GT3 2020',
  CarScreenNameShort: 'AMG GT3 2020',
} as const satisfies Partial<Driver>;

/**
 * Safety badges for the demo grid, so the LMU badge column has something to
 * show before a session is joined. Only values the badge sheet carries; see
 * BADGE_POSITIONS in lmuSpritePositions.ts.
 */
const DEMO_BADGES = [
  'sr-saint',
  'sr-clean',
  'sr-noob',
  'sr-warning',
  'sr-probation',
] as const;

const classEstimates = (drivers: readonly Driver[], playerCarIdx: number) => {
  const estimates = new Map<number, number>();
  for (const driver of drivers) {
    if (driver.CarIdx === playerCarIdx || estimates.has(driver.CarClassID)) {
      continue;
    }
    estimates.set(driver.CarClassID, driver.CarClassEstLapTime);
  }
  return estimates;
};

export function createDemoSession(base: Session): Session {
  const playerCarIdx = base.DriverInfo.DriverCarIdx;
  const drivers = base.DriverInfo.Drivers.map((driver, index) => ({
    ...driver,
    ...(DEMO_GT3_CAR_IDXS.includes(driver.CarIdx) ? DEMO_GT3_CLASS : {}),
    // A badge and nothing else, so the LMU badge column shows what one looks
    // like while the Rating column keeps drawing the recorded licence: the
    // rank pair only takes over from a rating that carries ranks.
    LmuRating: { badge: DEMO_BADGES[index % DEMO_BADGES.length] },
  }));
  const estimates = classEstimates(drivers, playerCarIdx);
  // Demo mode: override CarID for P2P demo drivers
  return {
    ...base,
    WeekendInfo: {
      ...base.WeekendInfo,
      NumCarClasses: new Set(drivers.map((driver) => driver.CarClassID)).size,
      TeamRacing: 1,
      MinDrivers: 1,
      MaxDrivers: 4,
    },
    DriverInfo: {
      ...base.DriverInfo,
      Drivers: drivers.map((driver) => {
        if (driver.CarIsPaceCar) return driver;

        const teamIndex = (driver.CarIdx - 1) % DEMO_TEAM_NAMES.length;
        return {
          ...driver,
          TeamID: teamIndex + 1,
          TeamName: DEMO_TEAM_NAMES[teamIndex],
          CarID: P2P_DEMO_CAR_IDXS.includes(driver.CarIdx)
            ? P2P_IR18_CAR_ID
            : driver.CarID,
          CarClassEstLapTime:
            driver.CarIdx === playerCarIdx
              ? base.DriverInfo.DriverCarEstLapTime
              : (estimates.get(driver.CarClassID) ?? driver.CarClassEstLapTime),
        };
      }),
    },
  };
}
