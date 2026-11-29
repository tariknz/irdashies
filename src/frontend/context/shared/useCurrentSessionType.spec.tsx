import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Session, TrackStateSnapshot } from '@irdashies/types';
import { trackStateStorySnapshot } from '../../../../.storybook/trackStateSnapshot';
import { useSessionStore } from '../SessionStore/SessionStore';
import { useCurrentSessionType } from './useCurrentSessionType';

describe('useCurrentSessionType', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    useSessionStore.getState().resetSession();
  });

  it('resolves the session named by the latest track snapshot', () => {
    let publish: ((snapshot: TrackStateSnapshot) => void) | undefined;
    vi.stubGlobal('channelBridge', {
      subscribe(
        channel: string,
        receive: (snapshot: TrackStateSnapshot) => void
      ) {
        if (channel === 'track-state.snapshot') publish = receive;
        return () => undefined;
      },
    });
    useSessionStore.getState().setSession({
      SessionInfo: {
        Sessions: [
          { SessionNum: 0, SessionType: 'Practice' },
          { SessionNum: 1, SessionType: 'Race' },
        ],
      },
    } as Session);
    const { result } = renderHook(useCurrentSessionType);
    expect(result.current).toBeUndefined();
    act(() => publish?.({ ...trackStateStorySnapshot, sessionNum: 1 }));
    expect(result.current).toBe('Race');
    act(() => publish?.({ ...trackStateStorySnapshot, sessionNum: 0 }));
    expect(result.current).toBe('Practice');
  });
});
