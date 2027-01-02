import type { CarTyreHistory } from '@irdashies/types';
import mockSession from '../irsdk/node/utils/mock-data/session.json';

// Settings opens mid-race. Include a repeat on the player so switching
// between All pit stops and Changes only is visible even with a short grid.
export function createPreviewTyres() {
  const names = ['Medium', 'Hard', 'Soft', 'Dry', 'Wet', 'All-weather'];
  const catalogue = names.map((TireCompoundType, TireIndex) => ({
    TireIndex,
    TireCompoundType,
  }));
  const stints = [
    [0, 0, 1],
    [3, 4],
    [2, 0, 1, 1],
    [5],
    [1, 1, 1],
    [2, 0, 1, 4, 3],
  ];
  const current: number[] = [];
  const history: Record<number, CarTyreHistory> = {};
  const { Drivers, DriverCarIdx } = mockSession.DriverInfo;
  for (const { CarIdx, CarIsPaceCar } of Drivers) {
    if (CarIsPaceCar) {
      current[CarIdx] = -1;
      continue;
    }
    const offset = (CarIdx - DriverCarIdx) % stints.length;
    const sets = stints[(offset + stints.length) % stints.length];
    const all = sets.slice(0, -1);
    current[CarIdx] = sets[sets.length - 1];
    history[CarIdx] = {
      count: all.length,
      all,
      changes: all.filter((set, i) => set !== sets[i + 1]),
    };
  }
  return { catalogue, current, history };
}
