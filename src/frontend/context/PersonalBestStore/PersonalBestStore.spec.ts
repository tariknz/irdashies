import { beforeEach, describe, expect, it, vi } from 'vitest';
import { usePersonalBestStore } from './PersonalBestStore';

describe('rememberPersonalBest', () => {
  beforeEach(() => {
    usePersonalBestStore.setState({ personalBests: {} });
  });

  it('keeps a faster lap in memory without touching the bridge', () => {
    window.personalBestBridge = undefined;
    const { rememberPersonalBest } = usePersonalBestStore.getState();

    rememberPersonalBest('1', 'car', 90.5);
    expect(usePersonalBestStore.getState().personalBests['1:car']).toBe(90.5);

    rememberPersonalBest('1', 'car', 89.9);
    expect(usePersonalBestStore.getState().personalBests['1:car']).toBe(89.9);
  });

  it('ignores slower and invalid laps', () => {
    const { rememberPersonalBest } = usePersonalBestStore.getState();
    rememberPersonalBest('1', 'car', 90);

    rememberPersonalBest('1', 'car', 91);
    rememberPersonalBest('1', 'car', 0);
    rememberPersonalBest('1', 'car', Number.NaN);

    expect(usePersonalBestStore.getState().personalBests['1:car']).toBe(90);
  });
});

describe('setPersonalBest', () => {
  const bridge = () => {
    let stored: number | null = null;
    return {
      setPersonalBest: vi.fn(async (_t: unknown, _c: unknown, time: number) => {
        stored = time;
      }),
      getPersonalBest: vi.fn(async () => stored),
    };
  };

  it('saves a new best once when several Lap Time Logs report it', async () => {
    const pb = bridge();
    window.personalBestBridge =
      pb as unknown as typeof window.personalBestBridge;
    const { setPersonalBest } = usePersonalBestStore.getState();

    await Promise.all([
      setPersonalBest('7', 'dedupe-car', 88.1),
      setPersonalBest('7', 'dedupe-car', 88.1),
    ]);

    expect(pb.setPersonalBest).toHaveBeenCalledOnce();
    expect(usePersonalBestStore.getState().personalBests['7:dedupe-car']).toBe(
      88.1
    );

    await setPersonalBest('7', 'dedupe-car', 87.5);
    expect(pb.setPersonalBest).toHaveBeenCalledTimes(2);
  });

  it('tries again after a failed save', async () => {
    const pb = bridge();
    pb.setPersonalBest.mockRejectedValueOnce(new Error('disk full'));
    window.personalBestBridge =
      pb as unknown as typeof window.personalBestBridge;
    const { setPersonalBest } = usePersonalBestStore.getState();

    await expect(setPersonalBest('7', 'retry-car', 90)).rejects.toThrow();
    await setPersonalBest('7', 'retry-car', 90);

    expect(pb.setPersonalBest).toHaveBeenCalledTimes(2);
  });
});
