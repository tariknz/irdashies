import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useCarIdxAverageLapTime } from './useCarIdxAverageLapTime';
import { useLapTimes } from '../LapTimesStore/LapTimesStore';
import { useCarIdxClassEstLapTime } from '../SessionStore/SessionStore';

vi.mock('../LapTimesStore/LapTimesStore', () => ({
  useLapTimes: vi.fn(),
}));

vi.mock('../SessionStore/SessionStore', () => ({
  useCarIdxClassEstLapTime: vi.fn(),
}));

describe('useCarIdxAverageLapTime', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should return empty array when no session data', () => {
    vi.mocked(useLapTimes).mockReturnValue([]);
    vi.mocked(useCarIdxClassEstLapTime).mockReturnValue({});

    const { result } = renderHook(() => useCarIdxAverageLapTime());
    expect(result.current).toEqual([]);
  });

  it('should use class lap time as fallback when no lap time available', () => {
    const mockDrivers = {
      0: 90.5,
      1: 91.2,
    };

    vi.mocked(useCarIdxClassEstLapTime).mockReturnValue(mockDrivers);
    vi.mocked(useLapTimes).mockReturnValue([0, 0]);

    const { result } = renderHook(() => useCarIdxAverageLapTime());
    expect(result.current).toEqual([90.5, 91.2]);
  });

  it('should use actual lap times when available', () => {
    const mockDrivers = { 0: 90.5, 1: 91.2 };

    vi.mocked(useCarIdxClassEstLapTime).mockReturnValue(mockDrivers);
    vi.mocked(useLapTimes).mockReturnValue([89.8, 90.1]);

    const { result } = renderHook(() => useCarIdxAverageLapTime());
    expect(result.current).toEqual([89.8, 90.1]);
  });

  it('should handle mixed known and unknown lap times', () => {
    const mockDrivers = { 0: 90.5, 1: 91.2 };

    vi.mocked(useCarIdxClassEstLapTime).mockReturnValue(mockDrivers);
    vi.mocked(useLapTimes).mockReturnValue([89.8, 0]);

    const { result } = renderHook(() => useCarIdxAverageLapTime());
    expect(result.current).toEqual([89.8, 91.2]);
  });

  it('should handle missing car indices in session data', () => {
    const mockDrivers = { 1: 91.2 };

    vi.mocked(useCarIdxClassEstLapTime).mockReturnValue(mockDrivers);
    vi.mocked(useLapTimes).mockReturnValue([0, 0]);

    const { result } = renderHook(() => useCarIdxAverageLapTime());
    expect(result.current).toEqual([-1, 91.2]);
  });
});
