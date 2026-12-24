import { describe, expect, it } from 'vitest';
import type { Driver, Session } from '@irdashies/types';
import { fillMissingCarClasses } from './carClassCatalog';
import { iracingCarClasses } from './iracingCarClasses';

const catalog = {
  2268: ['GT4 Class', 49],
  4029: ['GTP', 179],
} as const;

const driver = (overrides: Partial<Driver>): Driver =>
  ({
    CarIdx: 0,
    CarClassID: 2268,
    CarClassShortName: '',
    CarClassRelSpeed: 0,
    CarClassColor: 0xffffff,
    CarIsPaceCar: 0,
    IsSpectator: 0,
    ...overrides,
  }) as Driver;

const session = (drivers: Driver[]) =>
  ({
    WeekendInfo: { SimMode: 'replay' },
    DriverInfo: { DriverCarIdx: 0, Drivers: drivers },
  }) as unknown as Session;

describe('fillMissingCarClasses', () => {
  it('fills the class name and speed a saved replay blanks', () => {
    const raw = session([
      driver({ CarIdx: 0 }),
      driver({ CarIdx: 1, CarClassID: 4029, CarClassShortName: null as never }),
    ]);

    const filled = fillMissingCarClasses(raw, catalog);

    expect(
      filled.DriverInfo.Drivers.map((d) => [
        d.CarClassShortName,
        d.CarClassRelSpeed,
      ])
    ).toEqual([
      ['GT4 Class', 49],
      ['GTP', 179],
    ]);
    expect(raw.DriverInfo.Drivers[0].CarClassShortName).toBe('');
  });

  it('returns the session itself when every class has a name', () => {
    const raw = session([
      driver({ CarClassShortName: 'GT4 Class', CarClassRelSpeed: 49 }),
    ]);
    expect(fillMissingCarClasses(raw, catalog)).toBe(raw);
  });

  it('keeps a class name or speed the session gives', () => {
    const named = driver({ CarIdx: 0, CarClassShortName: 'GT4 Cup' });
    const raw = session([
      named,
      driver({ CarIdx: 1, CarClassShortName: ' ', CarClassRelSpeed: 47 }),
    ]);

    const [first, second] = fillMissingCarClasses(raw, catalog).DriverInfo
      .Drivers;

    expect(first).toBe(named);
    expect(second).toMatchObject({
      CarClassShortName: 'GT4 Class',
      CarClassRelSpeed: 47,
    });
  });

  it('keeps a class name the session YAML read as a number', () => {
    const raw = session([
      driver({ CarClassShortName: 2024 as never, CarClassRelSpeed: 49 }),
    ]);
    expect(fillMissingCarClasses(raw, catalog)).toBe(raw);
  });

  it('leaves unknown classes, the pace car and spectators alone', () => {
    const raw = session([
      driver({ CarIdx: 0, CarClassID: 9999 }),
      driver({ CarIdx: 1, CarIsPaceCar: 1 }),
      driver({ CarIdx: 2, IsSpectator: 1 }),
    ]);
    expect(fillMissingCarClasses(raw, catalog)).toBe(raw);
  });

  it('bundles the class seen in a saved replay', () => {
    expect(iracingCarClasses[2268]).toEqual(['GT4 Class', 49]);
  });
});
