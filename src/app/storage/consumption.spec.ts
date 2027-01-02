import { expect, it } from 'vitest';
import {
  summarizeConsumption,
  consumptionKey,
  type SavedLap,
} from './consumption';

it('only shares clean live medians, separated by simulator and stripped of filenames and lap details', () => {
  const lap: SavedLap = {
    liveSimulator: 'lmu',
    lapNumber: 1,
    fuelUsed: 3,
    virtualEnergyUsed: 5,
    lapTime: 100,
    timestamp: 123,
    isOutLap: false,
    isValidForCalc: true,
    isGreenFlag: true,
  };
  const key = 'track:my.veh';
  const id = consumptionKey('lmu', key);
  const excluded = [
    { isGreenFlag: false },
    { isInLap: true },
    { isOutLap: true },
    { wasTowed: true },
    { isValidForCalc: false },
    { liveSimulator: undefined },
    { liveSimulator: 'iracing' as const },
  ].map((fields) => ({
    ...lap,
    fuelUsed: 12,
    virtualEnergyUsed: 15,
    ...fields,
  }));
  expect(summarizeConsumption({ [key]: [lap, lap, ...excluded] })).toEqual({});
  expect(
    summarizeConsumption({
      [key]: [
        lap,
        { ...lap, fuelUsed: 4, virtualEnergyUsed: 7 },
        { ...lap, fuelUsed: 40, virtualEnergyUsed: 9 },
        ...excluded,
      ],
    })
  ).toEqual({ ['fuel:' + id]: 4, ['energy:' + id]: 7 });
});
