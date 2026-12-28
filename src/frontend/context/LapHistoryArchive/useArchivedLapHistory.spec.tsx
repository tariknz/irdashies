import {
  useReplayContextStore,
  INITIAL_REPLAY_CONTEXT,
} from '../ReplayContextStore';
import { useReplayRebuildStore } from '../ReplayRebuildStore/ReplayRebuildStore';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LapHistoryBridge, LapHistorySnapshot } from '@irdashies/types';
import { useArchivedLapHistory } from './useArchivedLapHistory';
import { useSessionStore } from '../SessionStore/SessionStore';
import type { Session } from '@irdashies/types';

const history = (sessionNum: number) =>
  ({ sessionNum, version: 1 }) as LapHistorySnapshot;

const installBridge = (getArchived: LapHistoryBridge['getArchived']) => {
  window.lapHistoryBridge = { getArchived };
};

describe('useArchivedLapHistory', () => {
  afterEach(() => {
    useReplayContextStore.getState().reset();
    delete window.lapHistoryBridge;
    useSessionStore.getState().resetSession();
  });

  it('refetches the same session on a source change', async () => {
    const select = (provenance: 'archived' | 'reconstructed') =>
      act(() =>
        useReplayContextStore.getState().setSnapshot({
          ...INITIAL_REPLAY_CONTEXT,
          mode: 'replayFile',
          provenance,
          subSessionId: '123',
        })
      );
    select('archived');
    installBridge(
      vi
        .fn()
        .mockResolvedValueOnce(history(2))
        .mockResolvedValueOnce({ ...history(2), version: 5 })
    );
    const { result } = renderHook(() => useArchivedLapHistory(2, '123'));
    await waitFor(() => expect(result.current).toEqual(history(2)));
    select('reconstructed');
    await waitFor(() => expect(result.current?.version).toBe(5));
  });
  it('reloads the same session once a rescan completes', async () => {
    const get = vi.fn().mockResolvedValue(history(2));
    installBridge(get);
    const { unmount, result } = renderHook(() =>
      useArchivedLapHistory(2, '123')
    );
    await waitFor(() => expect(get).toHaveBeenCalledOnce());
    act(() =>
      useReplayRebuildStore.getState().setSnapshot({
        version: 3,
        status: {
          kind: 'done',
          incidentsTotal: 1,
          lapsTotal: 3,
          completedAt: 5,
        },
      })
    );
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(result.current).toEqual(history(2)));
    const loaded = result.current;
    act(() =>
      useReplayRebuildStore
        .getState()
        .setSnapshot({ version: 4, status: { kind: 'preparing' } })
    );
    expect(result.current).toBe(loaded);
    expect(get).toHaveBeenCalledTimes(2);
    act(() =>
      useReplayRebuildStore.getState().setSnapshot({
        version: 5,
        status: {
          kind: 'done',
          incidentsTotal: 2,
          lapsTotal: 4,
          completedAt: 6,
        },
      })
    );
    await waitFor(() => expect(get).toHaveBeenCalledTimes(3));
    unmount();
    useReplayRebuildStore.getState().reset();
  });

  it('shows the league classes of the replay session loaded for it', async () => {
    const archived: LapHistorySnapshot = {
      carCount: 3,
      capacity: 1,
      count: [1, 1, 1],
      start: [0, 0, 0],
      lap: [1, 1, 1],
      sessionTime: [90, 91, 92],
      classPosition: [1, 1, 2],
      position: [1, 2, 3],
      flags: [0, 0, 0],
      sessionNum: 2,
      version: 1,
    };
    installBridge(vi.fn(() => Promise.resolve(archived)));
    useSessionStore.getState().setSession({
      DriverInfo: {
        Drivers: [
          { CarIdx: 1, CarClassID: 900000, SimCarClassID: 7, UserName: 'B' },
          { CarIdx: 2, CarClassID: 900000, SimCarClassID: 8, UserName: 'C' },
        ],
        LeagueHiddenDrivers: [{ CarIdx: 0, CarClassID: 7, UserName: 'A' }],
      },
    } as unknown as Session);

    const { result } = renderHook(() => useArchivedLapHistory(2, 'event'));

    await waitFor(() => expect(result.current?.sessionNum).toBe(2));
    expect(result.current?.classPosition).toEqual([0, 1, 2]);
    expect(archived.classPosition).toEqual([1, 1, 2]);
  });

  it('loads nothing for a null session', () => {
    const getArchived = vi.fn(() => Promise.resolve(history(0)));
    installBridge(getArchived);

    const { result } = renderHook(() => useArchivedLapHistory(null));

    expect(result.current).toBeNull();
    expect(getArchived).not.toHaveBeenCalled();
  });

  it('returns null without a bridge', () => {
    const { result } = renderHook(() => useArchivedLapHistory(1));

    expect(result.current).toBeNull();
  });

  it('loads the requested session', async () => {
    const getArchived = vi.fn((sessionNum: number) =>
      Promise.resolve(history(sessionNum))
    );
    installBridge(getArchived);

    const { result } = renderHook(() => useArchivedLapHistory(2, 'event'));

    await waitFor(() => expect(result.current?.sessionNum).toBe(2));
    expect(getArchived).toHaveBeenCalledWith(2);
  });

  it('never returns the previous session while the next one loads', async () => {
    let resolveSecond: (value: LapHistorySnapshot | null) => void = () =>
      undefined;
    const getArchived = vi
      .fn<LapHistoryBridge['getArchived']>()
      .mockResolvedValueOnce(history(1))
      .mockImplementationOnce(
        () =>
          new Promise<LapHistorySnapshot | null>(
            (resolve) => (resolveSecond = resolve)
          )
      );
    installBridge(getArchived);

    const { result, rerender } = renderHook(
      ({ sessionNum }) => useArchivedLapHistory(sessionNum, 'event'),
      { initialProps: { sessionNum: 1 } }
    );
    await waitFor(() => expect(result.current?.sessionNum).toBe(1));

    rerender({ sessionNum: 2 });
    expect(result.current).toBeNull();

    resolveSecond(history(2));
    await waitFor(() => expect(result.current?.sessionNum).toBe(2));
  });

  it('refetches when the event changes', async () => {
    const getArchived = vi.fn(() => Promise.resolve(history(0)));
    installBridge(getArchived);

    const { rerender } = renderHook(
      ({ eventId }) => useArchivedLapHistory(0, eventId),
      { initialProps: { eventId: 'a' } }
    );
    await waitFor(() => expect(getArchived).toHaveBeenCalledTimes(1));

    rerender({ eventId: 'b' });

    await waitFor(() => expect(getArchived).toHaveBeenCalledTimes(2));
  });
});
