import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useSwitchCamera } from './useSwitchCamera';

const logger = vi.hoisted(() => ({ warn: vi.fn() }));
vi.mock('@irdashies/utils/logger', () => ({ default: logger }));

const withBridge = (switchCamera: (groupNum: number) => Promise<void>) => {
  Object.defineProperty(window, 'raceControlBridge', {
    configurable: true,
    value: { switchCamera },
  });
};

describe('useSwitchCamera', () => {
  afterEach(() => {
    Reflect.deleteProperty(window, 'raceControlBridge');
    logger.warn.mockClear();
  });

  it('switches to the camera group number', () => {
    const switchCamera = vi.fn().mockResolvedValue(undefined);
    withBridge(switchCamera);
    const { result } = renderHook(() => useSwitchCamera());

    result.current(14);

    expect(switchCamera).toHaveBeenCalledWith(14);
  });

  it('logs a failed request instead of throwing', async () => {
    withBridge(vi.fn().mockRejectedValue(new Error('no sim')));
    const { result } = renderHook(() => useSwitchCamera());

    result.current(14);

    await vi.waitFor(() => expect(logger.warn).toHaveBeenCalled());
  });

  it('does nothing without a bridge', () => {
    const { result } = renderHook(() => useSwitchCamera());

    expect(() => result.current(14)).not.toThrow();
  });
});
