import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LMU_CAR_ID_BASE, LMU_MANUFACTURERS } from '@irdashies/types';
import { CarManufacturer } from './CarManufacturer';
import { LMU_MANUFACTURER_SPRITE_POSITIONS } from './lmuManufacturerSpritePositions';
import { CAR_MANUFACTURER_SPRITE_POSITIONS } from './carManufacturerSpritePositions';

/**
 * Which manufacturer sheet a car is drawn from.
 *
 * LMU and iRacing share only some marques -- LMU runs Oreca, Duqueine,
 * Ginetta, Glickenhaus, Vanwall and Isotta Fraschini, none of which iRacing
 * has -- so each has its own sheet. The car id decides between them, which is
 * why no prop saying "this is LMU" has to reach the row.
 */
const sheetOf = (carId: number): string | undefined => {
  const { container } = render(<CarManufacturer carId={carId} />);
  const style = container.querySelector('span')?.getAttribute('style') ?? '';
  return /url\(([^)]*)\)/.exec(style)?.[1];
};

describe('CarManufacturer and the two sheets', () => {
  it('draws an LMU car from the LMU sheet', () => {
    const oreca = LMU_MANUFACTURERS.find((m) => m.manufacturer === 'oreca');
    expect(oreca).toBeDefined();
    expect(sheetOf(oreca?.id ?? 0)).toContain('lmu_car_manufacturer');
  });

  it('draws the Temerario GT3 with the iRacing Lamborghini badge', () => {
    const { container } = render(<CarManufacturer carId={220} />);
    const badge = container.querySelector('span');
    const { x, y } = CAR_MANUFACTURER_SPRITE_POSITIONS.lamborghini;
    expect(badge?.style.backgroundImage).toContain('/car_manufacturer.png');
    expect(badge?.style.backgroundPosition).toBe(`${-x}em ${-y}em`);
  });

  it('has a sprite cell for every LMU marque it claims to know', () => {
    // A manufacturer in the list with no cell renders nothing, which looks
    // exactly like a car the list does not cover -- so the list and the sheet
    // have to agree exactly, with no exceptions carved out.
    const missing = LMU_MANUFACTURERS.filter(
      (m) => !(m.manufacturer in LMU_MANUFACTURER_SPRITE_POSITIONS)
    ).map((m) => m.manufacturer);

    expect(missing).toEqual([]);
  });

  it('gives every LMU marque a distinct cell', () => {
    const cells = Object.values(LMU_MANUFACTURER_SPRITE_POSITIONS).map(
      (p) => `${p.x},${p.y}`
    );
    expect(new Set(cells).size).toBe(cells.length);
  });

  it('keeps every LMU id at or above the base', () => {
    // The boundary is the only thing telling the renderer which sheet to use.
    for (const { id } of LMU_MANUFACTURERS) {
      expect(id).toBeGreaterThanOrEqual(LMU_CAR_ID_BASE);
    }
  });

  it('renders nothing for an id the list does not cover', () => {
    // An LMU-range id with no entry, which is what a model string nothing
    // matches now produces.
    const { container } = render(
      <CarManufacturer carId={LMU_CAR_ID_BASE + 9999} />
    );
    expect(container.querySelector('span')).toBeNull();
  });
});

describe('LMU manufacturers and their sheet', () => {
  it("names a badge that exists in LMU's own sprite sheet", () => {
    // A key with no sprite renders nothing, silently -- which is the one
    // failure mode of a hand-written list of names.
    //
    // LMU's sheet, not the shared one: the two games have only some marques
    // in common, and checking against iRacing's was what kept this list down
    // to the thirteen it happened to share. Oreca, Duqueine, Ginetta,
    // Glickenhaus, Vanwall and Isotta Fraschini could not be added at all.
    LMU_MANUFACTURERS.forEach(({ manufacturer, name }) => {
      expect(
        manufacturer in LMU_MANUFACTURER_SPRITE_POSITIONS,
        `${name} has no sprite for '${manufacturer}'`
      ).toBe(true);
    });
  });
});
