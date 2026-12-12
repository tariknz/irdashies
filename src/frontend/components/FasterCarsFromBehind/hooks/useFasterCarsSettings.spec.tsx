import { describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useFasterCarsSettings } from './useFasterCarsSettings';

const dashboard = vi.hoisted(() => ({
  config: {} as Record<string, unknown>,
}));

vi.mock('@irdashies/context', () => ({
  useDashboard: () => ({
    currentDashboard: {
      widgets: [{ id: 'fastercarsfrombehind', config: dashboard.config }],
    },
  }),
}));

const settingsWith = (config: Record<string, unknown>) => {
  dashboard.config = config;
  return renderHook(() => useFasterCarsSettings()).result.current;
};

describe('useFasterCarsSettings', () => {
  it('keeps saved values of the right type, false included', () => {
    expect(
      settingsWith({
        progressBarPosition: 'fullRow',
        showClass: false,
        showClassPosition: false,
        showPosition: true,
      })
    ).toMatchObject({
      progressBarPosition: 'fullRow',
      showClass: false,
      showClassPosition: false,
      showPosition: true,
    });
  });

  it('falls back to the defaults for values of the wrong type', () => {
    expect(
      settingsWith({
        progressBarPosition: 'sideways',
        showClass: 'false',
        showClassPosition: 0,
        showPosition: 'false',
      })
    ).toMatchObject({
      progressBarPosition: 'underRow',
      showClass: true,
      showClassPosition: true,
      showPosition: false,
    });
  });
});
