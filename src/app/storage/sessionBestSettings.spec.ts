import { describe, expect, it, vi } from 'vitest';
import type { DashboardLayout } from '@irdashies/types';

vi.mock('./dashboards', () => ({
  getCurrentProfileId: vi.fn(),
  getDashboard: vi.fn(),
}));
vi.mock('./dashboardEvents', () => ({ onDashboardUpdated: vi.fn() }));

import { sessionBestMaxDriversOf } from './sessionBestSettings';

const dashboard = (sessionBestMaxDrivers: unknown) =>
  ({
    widgets: [{ id: 'laptrace', config: { sessionBestMaxDrivers } }],
  }) as unknown as DashboardLayout;

describe('sessionBestMaxDriversOf', () => {
  it('reads the saved setting', () => {
    expect(sessionBestMaxDriversOf(dashboard(8))).toBe(8);
  });

  it('falls back to the default for anything that is not a positive number', () => {
    for (const saved of [undefined, 0, -3, Number.NaN, '7', null]) {
      expect(sessionBestMaxDriversOf(dashboard(saved))).toBe(5);
    }
    expect(sessionBestMaxDriversOf(null)).toBe(5);
  });

  it('takes the larger limit of a switched-on instance on the session best', () => {
    const layout = {
      widgets: [
        { id: 'laptrace', config: { sessionBestMaxDrivers: 3 } },
        {
          id: 'laptrace-b',
          type: 'laptrace',
          enabled: true,
          config: { referenceSource: 'session', sessionBestMaxDrivers: 9 },
        },
        {
          id: 'laptrace-c',
          type: 'laptrace',
          enabled: false,
          config: { referenceSource: 'session', sessionBestMaxDrivers: 20 },
        },
        {
          id: 'laptrace-d',
          type: 'laptrace',
          enabled: true,
          config: { referenceSource: 'best', sessionBestMaxDrivers: 15 },
        },
      ],
    } as unknown as DashboardLayout;

    expect(sessionBestMaxDriversOf(layout)).toBe(9);
  });
});
