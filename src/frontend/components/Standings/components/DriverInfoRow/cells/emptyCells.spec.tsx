import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { CountryFlagsCell } from './CountryFlagsCell';
import { CarManufacturerCell } from './CarManufacturerCell';

/**
 * Cells that draw nothing draw nothing -- not a digit.
 *
 * The car-manufacturer cell guards its content with `{carId && <Thing/>}`, and
 * carId's "absent" value is 0. A falsy non-boolean on the left of `&&` is what
 * the expression evaluates to, and React renders a number as text, so the row
 * showed a literal `0` wherever the marque was missing.
 *
 * The country-flag cell is deliberately unguarded: CountryFlag now draws the UN
 * flag when there is no country (every LMU AI has no nationality and no flair
 * id), so it never leaks a 0 either.
 *
 * Covered at the cell rather than only at the component because the component
 * was always right: it is the caller's guard that leaked.
 */
const cellContent = (element: React.ReactElement, column: string) =>
  render(
    <table>
      <tbody>
        <tr>{element}</tr>
      </tbody>
    </table>
  ).container.querySelector(`[data-column="${column}"]`) as HTMLElement;

describe('CountryFlagsCell with no country draws the UN flag', () => {
  it('renders the UN flag, not a zero', () => {
    const cell = cellContent(<CountryFlagsCell />, 'countryFlags');
    expect(cell.textContent).toBe('');
    expect(cell.querySelector('.fi.fi-un')).not.toBeNull();
  });

  it('renders the UN flag for a flair id of 0', () => {
    // What an LMU driver carries: the flair id is iRacing's and is left at 0.
    const cell = cellContent(<CountryFlagsCell flairId={0} />, 'countryFlags');
    expect(cell.querySelector('.fi.fi-un')).not.toBeNull();
  });

  it('renders no text for a country flag-icons does not carry', () => {
    const cell = cellContent(
      <CountryFlagsCell flairId={0} countryCode="ZZ" />,
      'countryFlags'
    );
    expect(cell.textContent).toBe('');
  });

  it('still draws a flag it can resolve', () => {
    const cell = cellContent(
      <CountryFlagsCell flairId={0} countryCode="FR" />,
      'countryFlags'
    );
    expect(cell.querySelector('.fi.fi-fr')).not.toBeNull();
  });
});

describe('CarManufacturerCell with no marque', () => {
  it('renders nothing, not a zero', () => {
    const cell = cellContent(<CarManufacturerCell />, 'carManufacturer');
    expect(cell.textContent).toBe('');
  });

  it('renders nothing for a car id of 0', () => {
    // resolveLmuCarId returns 0 when no marque matches the vehicle name, and
    // iRacing's own ids start at 1 -- so 0 is the absence of a car, not one.
    const cell = cellContent(
      <CarManufacturerCell carId={0} />,
      'carManufacturer'
    );
    expect(cell.textContent).toBe('');
    expect(cell.querySelector('span[style]')).toBeNull();
  });

  it('does not reach for the other sim’s sheet at id 0', () => {
    // `isLmu` is false at 0, and the iRacing sheet has an `unknown` cell, so
    // letting 0 through drew a badge from the wrong game rather than none.
    const cell = cellContent(
      <CarManufacturerCell carId={0} />,
      'carManufacturer'
    );
    expect(cell.innerHTML).not.toContain('background-image');
  });
});
