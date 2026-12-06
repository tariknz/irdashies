import type { Session } from '@irdashies/types';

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

export function createDemoSession(base: Session): Session {
  // Demo mode: override CarID for P2P demo drivers
  return {
    ...base,
    WeekendInfo: {
      ...base.WeekendInfo,
      TeamRacing: 1,
      MinDrivers: 1,
      MaxDrivers: 4,
    },
    DriverInfo: {
      ...base.DriverInfo,
      Drivers: base.DriverInfo.Drivers.map((driver) => {
        if (driver.CarIsPaceCar) return driver;

        const teamIndex = (driver.CarIdx - 1) % DEMO_TEAM_NAMES.length;
        return {
          ...driver,
          TeamID: teamIndex + 1,
          TeamName: DEMO_TEAM_NAMES[teamIndex],
          CarID: P2P_DEMO_CAR_IDXS.includes(driver.CarIdx)
            ? P2P_IR18_CAR_ID
            : driver.CarID,
        };
      }),
    },
  };
}
