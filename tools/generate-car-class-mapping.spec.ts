import { describe, expect, it, vi } from 'vitest';
import {
  buildCarClassMapping,
  generateCarClassMapping,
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

  it('keeps the known speed when the download has none', () => {
    const entries = buildCarClassMapping(
      [
        {
          car_class_id: 4012,
          short_name: 'Toyota GR86',
          relative_speed: null as never,
        },
        { car_class_id: 6000, short_name: 'New Class', relative_speed: NaN },
      ],
      { 4012: ['Toyota GR86', 36] }
    );

    expect(entries).toEqual([
      [4012, ['Toyota GR86', 36]],
      [6000, ['New Class', 0]],
    ]);
  });
});

describe('generateCarClassMapping', () => {
  it('leaves the bundled mapping alone when no catalog was downloaded', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(() =>
      generateCarClassMapping('./asset-data/no-such-catalog.json')
    ).not.toThrow();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('left the bundled class mapping unchanged')
    );
    warn.mockRestore();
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
