import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CountryFlagsCell } from './CountryFlagsCell';

const mocks = vi.hoisted(() => ({ simulator: null as string | null }));

vi.mock('@irdashies/context', () => ({
  useActiveSimulator: () => mocks.simulator,
}));

const renderCell = (flairId?: number, countryCode?: string) =>
  render(
    <table>
      <tbody>
        <tr>
          <CountryFlagsCell flairId={flairId} countryCode={countryCode} />
        </tr>
      </tbody>
    </table>
  );

const cell = (container: HTMLElement) =>
  container.querySelector('td[data-column="countryFlags"]');

afterEach(() => {
  mocks.simulator = null;
});

describe('CountryFlagsCell', () => {
  it('draws the unknown flag for an LMU driver the sim has no country for', () => {
    // LMU sends an empty nationality for roughly half a grid, and its own UI
    // shows an unknown flag rather than an empty gap.
    mocks.simulator = 'lmu';
    const { container } = renderCell(0);

    expect(cell(container)?.querySelector('.fi-un')).not.toBeNull();
  });

  it('draws the country LMU named', () => {
    mocks.simulator = 'lmu';
    const { container } = renderCell(0, 'de');

    expect(cell(container)?.querySelector('.fi-de')).not.toBeNull();
    expect(cell(container)?.querySelector('.fi-un')).toBeNull();
  });

  it('looks a flair id up under iRacing', () => {
    mocks.simulator = 'iracing';
    const { container } = renderCell(71);

    expect(cell(container)?.querySelector('.fi-fr')).not.toBeNull();
  });

  it('draws nothing for an iRacing car with no flair id', () => {
    mocks.simulator = 'iracing';
    const { container } = renderCell(0);

    expect(cell(container)?.querySelector('.fi')).toBeNull();
  });
});
