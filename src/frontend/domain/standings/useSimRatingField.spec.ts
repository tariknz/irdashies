import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Driver } from '@irdashies/types';

const state = vi.hoisted(() => ({
  drivers: [] as Partial<Driver>[],
  hidden: [] as Partial<Driver>[],
  positions: undefined as number[] | undefined,
}));

vi.mock('@irdashies/context', () => ({
  useSessionDrivers: () => state.drivers,
  useSessionLeagueHiddenDrivers: () => state.hidden,
  useStandingsSelector: (
    selector: (snapshot: { carIdxSimClassPosition?: number[] }) => unknown
  ) => selector({ carIdxSimClassPosition: state.positions }),
}));

import { useSimRatingField } from './useSimRatingField';

describe('useSimRatingField', () => {
  beforeEach(() => {
    state.drivers = [{ CarIdx: 0, CarClassID: 7 }];
    state.hidden = [];
    state.positions = undefined;
  });

  it('is undefined while no league changes classes or hides cars', () => {
    state.drivers = [
      { CarIdx: 0, CarClassID: 7, SimCarClassID: 7, SimUserName: 'A' },
    ];
    expect(
      renderHook(() => useSimRatingField()).result.current
    ).toBeUndefined();
  });

  it('is present while a league reclasses cars, before sim positions arrive', () => {
    state.drivers = [{ CarIdx: 0, CarClassID: 900000, SimCarClassID: 7 }];
    expect(renderHook(() => useSimRatingField()).result.current).toEqual({
      drivers: state.drivers,
      classPositions: [],
    });
  });

  it('is present while a league hides cars', () => {
    state.hidden = [{ CarIdx: 1, CarClassID: 7 }];
    expect(
      renderHook(() => useSimRatingField()).result.current?.drivers
    ).toHaveLength(2);
  });
});
