import { describe, expect, it } from 'vitest';
import {
  buildCarClassMapping,
  renderCarClassMapping,
} from './generate-car-class-mapping';

describe('buildCarClassMapping', () => {
  it('updates known classes, adds new ones and keeps retired ones', () => {
    const entries = buildCarClassMapping(
      [
        { car_class_id: 4012, short_name: 'Toyota GR86', relative_speed: 38 },
        { car_class_id: 2268, short_name: ' GT4 Class ', relative_speed: 49 },
        { car_class_id: 5000, short_name: '', relative_speed: 10 },
      ],
      { 4012: ['Toyota GR86', 36], 11: ['Old Class', 20] }
    );

    expect(entries).toEqual([
      [11, ['Old Class', 20]],
      [2268, ['GT4 Class', 49]],
      [4012, ['Toyota GR86', 38]],
    ]);
  });
});

describe('renderCarClassMapping', () => {
  it('quotes names the way Prettier does', () => {
    const source = renderCarClassMapping([
      [1, ['SBRS', 40]],
      [1455, ["O'Reilly Series", 65]],
    ]);
    expect(source).toContain("  1: ['SBRS', 40],");
    expect(source).toContain(`  1455: ["O'Reilly Series", 65],`);
  });
});
