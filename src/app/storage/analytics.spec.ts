import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readData, readPreference, writeData, writeDataAsync } from './storage';

vi.mock('./storage', () => ({
  readData: vi.fn(),
  writeData: vi.fn(),
  readPreference: vi.fn(),
  writeDataAsync: vi.fn(),
}));
vi.mock('../logger', () => ({ default: { error: vi.fn() } }));

describe('pit timing sharing', () => {
  it.each([
    [undefined, undefined, true],
    [undefined, '0', false],
    [false, undefined, false],
    [false, '1', false],
    [true, undefined, true],
    ['false', undefined, false],
    [null, undefined, false],
  ] as const)(
    'resolves preference %s with pilot flag %s to %s',
    async (stored, flag, expected) => {
      vi.stubEnv('IRDASHIES_SHARE_PIT_TIMINGS', flag);
      try {
        vi.mocked(readPreference).mockResolvedValueOnce(stored);
        const { getPitTimingSharing } = await import('./analytics');
        expect(await getPitTimingSharing()).toBe(expected);
        expect(readPreference).toHaveBeenCalledWith('sharePitTimings');
        expect(writeDataAsync).not.toHaveBeenCalled();
      } finally {
        vi.unstubAllEnvs();
      }
    }
  );
});

describe('analytics consent cache', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.mocked(readData).mockReset();
    vi.mocked(writeData).mockReset();
  });

  it.each([true, false, undefined])(
    'loads consent once at startup: %s',
    async (stored) => {
      vi.mocked(readData).mockReturnValue(stored);
      const { getAnalyticsOptOut } = await import('./analytics');
      expect(getAnalyticsOptOut()).toBe(stored ?? false);
      expect(getAnalyticsOptOut()).toBe(stored ?? false);
      expect(readData).toHaveBeenCalledExactlyOnceWith('analyticsOptOut');
    }
  );

  it('immediately reflects settings changes without another synchronous read', async () => {
    const { getAnalyticsOptOut, setAnalyticsOptOut } =
      await import('./analytics');
    expect(getAnalyticsOptOut()).toBe(false);
    setAnalyticsOptOut(true);
    expect(getAnalyticsOptOut()).toBe(true);
    setAnalyticsOptOut(false);
    expect(getAnalyticsOptOut()).toBe(false);
    expect(readData).toHaveBeenCalledOnce();
    expect(vi.mocked(writeData).mock.calls).toEqual([
      ['analyticsOptOut', true],
      ['analyticsOptOut', false],
    ]);
  });

  it('tells listeners about each change, even when persistence fails', async () => {
    vi.mocked(readData).mockReturnValue(false);
    const { getAnalyticsOptOut, setAnalyticsOptOut, onAnalyticsOptOutChanged } =
      await import('./analytics');
    getAnalyticsOptOut();
    const listener = vi.fn();
    const stop = onAnalyticsOptOutChanged(listener);
    setAnalyticsOptOut(false);
    setAnalyticsOptOut(true);
    setAnalyticsOptOut(true);
    vi.mocked(writeData).mockImplementation(() => {
      throw new Error('disk full');
    });
    expect(() => setAnalyticsOptOut(false)).toThrow('disk full');
    stop();
    vi.mocked(writeData).mockReset();
    setAnalyticsOptOut(true);
    expect(listener.mock.calls).toEqual([[true], [false]]);
  });

  it('honours a new opt-out in memory even when persistence fails', async () => {
    const { getAnalyticsOptOut, setAnalyticsOptOut } =
      await import('./analytics');
    vi.mocked(writeData).mockImplementation(() => {
      throw new Error('disk full');
    });
    expect(() => setAnalyticsOptOut(true)).toThrow('disk full');
    expect(getAnalyticsOptOut()).toBe(true);
    expect(readData).not.toHaveBeenCalled();
  });
});
