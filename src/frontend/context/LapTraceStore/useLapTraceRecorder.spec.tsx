import { act, renderHook } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type {
  ChannelBridge,
  LapTraceSampleSnapshot,
  Session,
} from '@irdashies/types';
import { useLapTraceRecorder } from './useLapTraceRecorder';
import { useLapTraceStore } from './LapTraceStore';
import { useSessionStore } from '../SessionStore/SessionStore';

vi.mock('@irdashies/utils/logger', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

let referenceUpdatedCb: (() => void) | undefined;
let clearBestCb: (() => void) | undefined;
let clearOptimalCb:
  ((key: { trackId: number; carPath: string }) => void) | undefined;

const mockBridge = {
  getLapTrace: vi.fn().mockResolvedValue(null),
  saveLapTrace: vi.fn().mockResolvedValue(undefined),
  clearLapTrace: vi.fn().mockResolvedValue(undefined),
  pickAndParseIbtLap: vi.fn(),
  fetchLapTraceFromGarage61: vi.fn(),
  pickGarage61Csv: vi.fn(),
  notifyReferenceUpdated: vi.fn(),
  onReferenceUpdated: vi.fn((cb: () => void) => {
    referenceUpdatedCb = cb;
    return () => {
      referenceUpdatedCb = undefined;
    };
  }),
  requestClearBestLap: vi.fn(),
  onClearBestLap: vi.fn((cb: () => void) => {
    clearBestCb = cb;
    return () => {
      clearBestCb = undefined;
    };
  }),
  onClearOptimalLap: vi.fn(
    (cb: (key: { trackId: number; carPath: string }) => void) => {
      clearOptimalCb = cb;
      return () => {
        clearOptimalCb = undefined;
      };
    }
  ),
  getCurrentBestLapInfo: vi.fn().mockResolvedValue(null),
  getGarage61SearchInfo: vi.fn().mockResolvedValue(null),
  getSessionBestLap: vi.fn().mockResolvedValue(null),
  clearSessionBest: vi.fn().mockResolvedValue(false),
};

type ChannelCallback = (payload: unknown) => void;
let sampleCallback: ChannelCallback | undefined;
let subscribedRate: number | undefined;

const setSession = (overrides: Record<string, unknown> = {}) => {
  useSessionStore.setState({
    session: {
      WeekendInfo: {
        TrackID: 2,
        SubSessionID: 3,
        TrackLength: '5 km',
        TrackConfigName: 'Grand Prix',
        ...overrides,
      },
      DriverInfo: {
        DriverCarIdx: 1,
        Drivers: [
          { CarIdx: 0, CarPath: 'othercar' },
          { CarIdx: 1, CarPath: 'mycar' },
        ],
      },
    } as unknown as Session,
  });
};

let version = 0;

/** Publishes one co-sampled frame on the recorder's channel. */
const publishSample = (overrides: Partial<LapTraceSampleSnapshot> = {}) => {
  sampleCallback?.({
    sessionTime: 10,
    lapDistPct: 0.5,
    throttle: 1,
    brake: 0,
    speed: 50,
    gear: 4,
    brakeAbsActive: false,
    onPitRoad: false,
    isOnTrack: true,
    sessionNum: 0,
    lastLapTime: 0,
    lapCompleted: 0,
    incidentCount: 0,
    simLapInvalidated: false,
    offTrack: false,
    trackLimitsPoints: 0,
    version: ++version,
    ...overrides,
  } satisfies LapTraceSampleSnapshot);
};

/** Flush the promises a bootstrap runs through. */
const settle = () => act(async () => undefined);

describe('useLapTraceRecorder', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockBridge.getLapTrace.mockResolvedValue(null);
    window.lapTraceBridge = mockBridge;

    sampleCallback = undefined;
    subscribedRate = undefined;
    const subscribe = vi.fn(
      (channel: string, callback: ChannelCallback, rateHz?: number) => {
        if (channel === 'lap-trace.sample') {
          sampleCallback = callback;
          subscribedRate = rateHz;
        }
        return () => {
          if (channel === 'lap-trace.sample') sampleCallback = undefined;
        };
      }
    );
    window.channelBridge = { subscribe } as unknown as ChannelBridge;

    useLapTraceStore.getState().reset();
    useSessionStore.setState({ session: null });
  });

  afterEach(() => {
    delete window.lapTraceBridge;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    delete (window as any).channelBridge;
  });

  it('subscribes to the session best only while it is the chosen source', () => {
    const subscribe = window.channelBridge?.subscribe as ReturnType<
      typeof vi.fn
    >;
    const subscribedTo = () =>
      subscribe.mock.calls.map(([channel]) => channel as string);

    const view = renderHook(({ source }) => useLapTraceRecorder(source), {
      initialProps: { source: 'best' as 'best' | 'session' },
    });
    expect(subscribedTo()).not.toContain('lap-trace.session-best');

    view.rerender({ source: 'session' });
    expect(subscribedTo()).toContain('lap-trace.session-best');
  });

  it('hands session-best changes to the store, announcing only new captures after the first', () => {
    const callbacks: Record<string, ChannelCallback> = {};
    window.channelBridge = {
      subscribe: vi.fn((channel: string, callback: ChannelCallback) => {
        callbacks[channel] = callback;
        return () => undefined;
      }),
    } as unknown as ChannelBridge;
    const receive = vi
      .spyOn(useLapTraceStore.getState(), 'receiveSessionBest')
      .mockResolvedValue(undefined);
    renderHook(() => useLapTraceRecorder('session'));

    const publish = (lapTimeSec: number, restored = false) =>
      callbacks['lap-trace.session-best']?.({
        version: lapTimeSec,
        best: { carIdx: 3, driverName: 'Alice', lapTimeSec, restored },
        watchedCarIdxs: [1, 3],
      });
    const publishNotStarted = () =>
      callbacks['lap-trace.session-best']?.({
        version: 0,
        best: null,
        watchedCarIdxs: [],
      });
    publishNotStarted();
    publish(80);
    publishNotStarted();
    publish(80);
    publish(79);
    publish(78, true);

    const best = (lapTimeSec: number, restored = false) => ({
      carIdx: 3,
      driverName: 'Alice',
      lapTimeSec,
      restored,
    });
    expect(
      receive.mock.calls.map(([, received, announce]) => [received, announce])
    ).toEqual([
      [best(80), false],
      [best(80), true],
      [best(79), true],
      [best(78, true), false],
    ]);
    receive.mockRestore();
  });

  it('tells the store when the new session best is the driver own lap', () => {
    const callbacks: Record<string, ChannelCallback> = {};
    window.channelBridge = {
      subscribe: vi.fn((channel: string, callback: ChannelCallback) => {
        callbacks[channel] = callback;
        return () => undefined;
      }),
    } as unknown as ChannelBridge;
    const receive = vi
      .spyOn(useLapTraceStore.getState(), 'receiveSessionBest')
      .mockResolvedValue(undefined);
    renderHook(() => useLapTraceRecorder('session'));
    setSession();

    const publish = (carIdx: number, lapTimeSec: number, restored = false) =>
      callbacks['lap-trace.session-best']?.({
        version: lapTimeSec,
        best: { carIdx, driverName: 'Driver', lapTimeSec, restored },
        watchedCarIdxs: [1, 3],
      });
    publish(3, 80);
    publish(1, 79);
    publish(1, 78, true);

    expect(receive.mock.calls.map(([, , , ownLap]) => ownLap)).toEqual([
      false,
      true,
      false,
    ]);
    receive.mockRestore();
  });

  it('leaves the session best alone where no lap-trace bridge can fetch it', () => {
    delete window.lapTraceBridge;
    const subscribe = window.channelBridge?.subscribe as ReturnType<
      typeof vi.fn
    >;

    renderHook(() => useLapTraceRecorder('session'));

    expect(subscribe.mock.calls.map(([channel]) => channel)).not.toContain(
      'lap-trace.session-best'
    );
  });

  it('initializes with the track length parsed to metres', () => {
    const initialize = vi.spyOn(useLapTraceStore.getState(), 'initialize');
    renderHook(() => useLapTraceRecorder('best'));

    setSession();

    expect(initialize).toHaveBeenCalledWith(
      mockBridge,
      2,
      'Grand Prix',
      'mycar',
      5000
    );
  });

  it('cuts the optimal lap at the corners of the track being driven', async () => {
    const original = useLapTraceStore.getState().setOptimalSegments;
    const setOptimalSegments = vi.fn();
    useLapTraceStore.setState({ setOptimalSegments });
    try {
      renderHook(() => useLapTraceRecorder('optimal'));
      act(() => setSession({ TrackName: 'lagunaseca' }));
      await settle();

      const spans = setOptimalSegments.mock.lastCall?.[0] as {
        startM: number;
        endM: number;
      }[];
      expect(spans.length).toBeGreaterThan(1);
      expect(spans[0].startM).toBe(0);
      expect(spans[spans.length - 1].endM).toBe(5000);
    } finally {
      useLapTraceStore.setState({ setOptimalSegments: original });
    }
  });

  it('cuts the optimal lap again when the layout changes on the same track', async () => {
    const original = useLapTraceStore.getState().setOptimalSegments;
    const setOptimalSegments = vi.fn();
    useLapTraceStore.setState({ setOptimalSegments });
    try {
      renderHook(() => useLapTraceRecorder('optimal'));
      act(() => setSession({ TrackName: 'lagunaseca' }));
      await settle();
      const before = setOptimalSegments.mock.calls.length;

      act(() =>
        setSession({ TrackName: 'lagunaseca', TrackConfigName: 'Short' })
      );
      await settle();

      expect(setOptimalSegments.mock.calls.length).toBeGreaterThan(before);
      const spans = setOptimalSegments.mock.lastCall?.[0] as unknown[];
      expect(spans.length).toBeGreaterThan(1);
    } finally {
      useLapTraceStore.setState({ setOptimalSegments: original });
    }
  });

  it('initializes from a session that is already loaded', () => {
    // Alt+H unmounts the recorder and remounts it later against a session
    // store that never changed in between. Without seeding, `subscribe` would
    // stay silent until iRacing next republished, which in a solo stint may
    // not happen at all.
    setSession();
    const initialize = vi.spyOn(useLapTraceStore.getState(), 'initialize');

    renderHook(() => useLapTraceRecorder('best'));

    expect(initialize).toHaveBeenCalledWith(
      mockBridge,
      2,
      'Grand Prix',
      'mycar',
      5000
    );
  });

  it('re-initializes after a remount with no session change', () => {
    setSession();
    const first = renderHook(() => useLapTraceRecorder('best'));
    first.unmount();

    const initialize = vi.spyOn(useLapTraceStore.getState(), 'initialize');
    renderHook(() => useLapTraceRecorder('best'));

    expect(initialize).toHaveBeenCalledWith(
      mockBridge,
      2,
      'Grand Prix',
      'mycar',
      5000
    );
  });

  it('re-initializes after a disconnect reset with no session change', () => {
    setSession();
    const initialize = vi.spyOn(useLapTraceStore.getState(), 'initialize');
    renderHook(() => useLapTraceRecorder('best'));
    expect(initialize).toHaveBeenCalledTimes(1);

    // useResetOnDisconnect empties the store when the sim goes away, while
    // this hook stays mounted and keeps its cached session identity.
    act(() => {
      useLapTraceStore.getState().reset();
    });
    // Reconnecting to the same session republishes identical data, so the
    // identity matches and only the emptied store can trigger the bootstrap.
    act(() => {
      setSession();
    });

    expect(initialize).toHaveBeenCalledTimes(2);
    expect(useLapTraceStore.getState().activeLap).not.toBeNull();
  });

  it('re-initializes when frames resume after a reset', async () => {
    setSession();
    const initialize = vi.spyOn(useLapTraceStore.getState(), 'initialize');
    renderHook(() => useLapTraceRecorder('best'));
    // Let the bootstrap that mounting kicked off settle, as it has long since
    // done by the time telemetry frames are arriving.
    await settle();

    act(() => {
      useLapTraceStore.getState().reset();
    });
    // Frames can come back before any session republish — a reconnect to the
    // very same session publishes no change at all.
    act(() => {
      publishSample();
    });

    expect(initialize).toHaveBeenCalledTimes(2);
    expect(useLapTraceStore.getState().activeLap).not.toBeNull();

    // ...and the next frame is recorded rather than dropped.
    act(() => {
      publishSample({ sessionTime: 11, lapDistPct: 0.51 });
    });
    expect(useLapTraceStore.getState().activeLap?.samples.length).toBe(1);
  });

  it('does not re-initialize once per frame while recording', async () => {
    setSession();
    const initialize = vi.spyOn(useLapTraceStore.getState(), 'initialize');
    renderHook(() => useLapTraceRecorder('best'));
    await settle();

    act(() => {
      publishSample();
      publishSample({ sessionTime: 11, lapDistPct: 0.51 });
      publishSample({ sessionTime: 12, lapDistPct: 0.52 });
    });

    expect(initialize).toHaveBeenCalledTimes(1);
  });

  it('resolves the player car by CarIdx, not array position', () => {
    const initialize = vi.spyOn(useLapTraceStore.getState(), 'initialize');
    renderHook(() => useLapTraceRecorder('best'));

    useSessionStore.setState({
      session: {
        WeekendInfo: {
          TrackID: 2,
          SubSessionID: 3,
          TrackLength: '5 km',
          TrackConfigName: '',
        },
        DriverInfo: {
          DriverCarIdx: 7,
          Drivers: [
            { CarIdx: 3, CarPath: 'wrongcar' },
            { CarIdx: 7, CarPath: 'rightcar' },
          ],
        },
      } as unknown as Session,
    });

    expect(initialize).toHaveBeenCalledWith(
      mockBridge,
      2,
      '',
      'rightcar',
      5000
    );
  });

  it('does not initialize before the player car is known', () => {
    const initialize = vi.spyOn(useLapTraceStore.getState(), 'initialize');
    renderHook(() => useLapTraceRecorder('best'));

    useSessionStore.setState({
      session: {
        WeekendInfo: { TrackID: 2, SubSessionID: 3, TrackLength: '5 km' },
        DriverInfo: { DriverCarIdx: -1, Drivers: [] },
      } as unknown as Session,
    });

    expect(initialize).not.toHaveBeenCalled();
  });

  it('does not initialize without a valid track id', () => {
    const initialize = vi.spyOn(useLapTraceStore.getState(), 'initialize');
    renderHook(() => useLapTraceRecorder('best'));

    setSession({ TrackID: 0 });

    expect(initialize).not.toHaveBeenCalled();
  });

  it('does not initialize on an unparseable track length', () => {
    const initialize = vi.spyOn(useLapTraceStore.getState(), 'initialize');
    renderHook(() => useLapTraceRecorder('best'));

    setSession({ TrackLength: undefined });

    expect(initialize).not.toHaveBeenCalled();
  });

  it('re-initializes when the track config changes', () => {
    const initialize = vi.spyOn(useLapTraceStore.getState(), 'initialize');
    renderHook(() => useLapTraceRecorder('best'));

    setSession();
    setSession({ TrackConfigName: 'Reverse' });

    expect(initialize).toHaveBeenCalledTimes(2);
    expect(initialize).toHaveBeenLastCalledWith(
      mockBridge,
      2,
      'Reverse',
      'mycar',
      5000
    );
  });

  it('does not re-initialize when nothing relevant changed', () => {
    const initialize = vi.spyOn(useLapTraceStore.getState(), 'initialize');
    renderHook(() => useLapTraceRecorder('best'));

    setSession();
    setSession();
    setSession();

    expect(initialize).toHaveBeenCalledTimes(1);
  });

  it('subscribes to the co-sampled channel at the full 60 Hz', () => {
    renderHook(() => useLapTraceRecorder('best'));
    expect(sampleCallback).toBeDefined();
    expect(subscribedRate).toBe(60);
  });

  it('feeds every sample frame into the recorder as-is', () => {
    const collect = vi.spyOn(useLapTraceStore.getState(), 'collectPlayerFrame');
    renderHook(() => useLapTraceRecorder('best'));

    setSession();
    publishSample();

    expect(collect).toHaveBeenCalledWith(
      mockBridge,
      expect.objectContaining({
        lapDistPct: 0.5,
        sessionTime: 10,
        throttle: 1,
        brake: 0,
        speed: 50,
        gear: 4,
      })
    );
  });

  it('passes the telemetry lap time and completed-lap count through', () => {
    const collect = vi.spyOn(useLapTraceStore.getState(), 'collectPlayerFrame');
    renderHook(() => useLapTraceRecorder('best'));

    setSession();
    publishSample({ lastLapTime: 96.797, lapCompleted: 12 });

    expect(collect).toHaveBeenLastCalledWith(
      mockBridge,
      expect.objectContaining({ lastLapTime: 96.797, lapCompleted: 12 })
    );
  });

  it('reloads the reference when Settings signals an import or clear', () => {
    const setReference = vi.spyOn(
      useLapTraceStore.getState(),
      'setReferenceFromSource'
    );
    renderHook(() => useLapTraceRecorder('best'));
    setSession();
    setReference.mockClear();

    act(() => referenceUpdatedCb?.());

    expect(setReference).toHaveBeenCalledWith(mockBridge, 'best');
  });

  it('clears the best lap when Settings requests a reset', () => {
    const clearBest = vi.spyOn(useLapTraceStore.getState(), 'clearBestLap');
    renderHook(() => useLapTraceRecorder('best'));
    setSession();

    act(() => clearBestCb?.());

    expect(clearBest).toHaveBeenCalledWith(mockBridge);
  });

  it('clears the optimal lap only for the track and car it is recording', () => {
    const clearOptimal = vi.spyOn(
      useLapTraceStore.getState(),
      'clearOptimalLap'
    );
    renderHook(() => useLapTraceRecorder('best'));
    act(() => {
      useLapTraceStore.setState({ trackId: 2, carPath: 'mycar' });
    });

    act(() => clearOptimalCb?.({ trackId: 2, carPath: 'othercar' }));
    expect(clearOptimal).not.toHaveBeenCalled();

    act(() => clearOptimalCb?.({ trackId: 2, carPath: 'mycar' }));
    expect(clearOptimal).toHaveBeenCalledWith(mockBridge);
  });

  it('hands the store a bridge that cannot write when it must not save', async () => {
    const clearBest = vi.spyOn(useLapTraceStore.getState(), 'clearBestLap');
    renderHook(() => useLapTraceRecorder('best', false));
    setSession();

    act(() => clearBestCb?.());
    const bridge = clearBest.mock.calls[0][0];
    expect(bridge).not.toBe(mockBridge);
    await bridge?.saveLapTrace(2, 'car', 'best', {} as never);
    await bridge?.clearLapTrace(2, 'car', 'best');
    await bridge?.getLapTrace(2, 'car', 'best');

    expect(mockBridge.saveLapTrace).not.toHaveBeenCalled();
    expect(mockBridge.clearLapTrace).not.toHaveBeenCalled();
    expect(mockBridge.getLapTrace).toHaveBeenCalledWith(2, 'car', 'best');
  });

  it('starts or stops saving when the window that saves changes', () => {
    const clearBest = vi.spyOn(useLapTraceStore.getState(), 'clearBestLap');
    const { rerender } = renderHook(
      ({ persist }) => useLapTraceRecorder('best', persist),
      { initialProps: { persist: false } }
    );
    setSession();

    rerender({ persist: true });
    act(() => clearBestCb?.());
    expect(clearBest).toHaveBeenLastCalledWith(mockBridge);

    rerender({ persist: false });
    act(() => clearBestCb?.());
    expect(clearBest.mock.lastCall?.[0]).not.toBe(mockBridge);
  });

  it('re-reads the stored best when this window starts saving laps', () => {
    const reload = vi
      .spyOn(useLapTraceStore.getState(), 'reloadBestLapTime')
      .mockResolvedValue(undefined);
    const { rerender } = renderHook(
      ({ persist }) => useLapTraceRecorder('best', persist),
      { initialProps: { persist: false } }
    );
    expect(reload).not.toHaveBeenCalled();

    rerender({ persist: true });

    expect(reload).toHaveBeenCalledExactlyOnceWith(mockBridge);
  });

  it('re-reads the stored optimal lap when this window starts saving laps', () => {
    const reload = vi
      .spyOn(useLapTraceStore.getState(), 'reloadOptimalLap')
      .mockResolvedValue(undefined);
    const { rerender } = renderHook(
      ({ persist }) => useLapTraceRecorder('best', persist),
      { initialProps: { persist: false } }
    );
    expect(reload).not.toHaveBeenCalled();

    rerender({ persist: true });

    expect(reload).toHaveBeenCalledExactlyOnceWith(mockBridge);
  });

  it('abandons the re-read when this window stops saving laps', () => {
    const cancel = vi.spyOn(useLapTraceStore.getState(), 'cancelBestLapReload');
    const { rerender } = renderHook(
      ({ persist }) => useLapTraceRecorder('best', persist),
      { initialProps: { persist: true } }
    );
    expect(cancel).not.toHaveBeenCalled();

    rerender({ persist: false });

    expect(cancel).toHaveBeenCalledOnce();
  });

  it('does not re-read the stored best on a normal start', () => {
    const reload = vi
      .spyOn(useLapTraceStore.getState(), 'reloadBestLapTime')
      .mockResolvedValue(undefined);

    renderHook(() => useLapTraceRecorder('best'));

    expect(reload).not.toHaveBeenCalled();
  });

  it('ignores sample frames before the session is known', () => {
    const collect = vi.spyOn(useLapTraceStore.getState(), 'collectPlayerFrame');
    renderHook(() => useLapTraceRecorder('best'));

    publishSample();

    expect(collect).not.toHaveBeenCalled();
  });

  it('restarts the recorder when SessionNum changes', () => {
    const initialize = vi.spyOn(useLapTraceStore.getState(), 'initialize');
    renderHook(() => useLapTraceRecorder('best'));

    setSession();
    // First frame just establishes the baseline SessionNum (0); no restart yet.
    publishSample();
    expect(initialize).toHaveBeenCalledTimes(1);

    publishSample({ sessionNum: 1 });
    expect(initialize).toHaveBeenCalledTimes(2);
  });

  it.each([null, -1])(
    'preserves the known session across an unknown snapshot (%s) on show',
    async (sessionNum) => {
      const initialize = vi.spyOn(useLapTraceStore.getState(), 'initialize');
      renderHook(() => useLapTraceRecorder('best'));
      setSession();
      await settle();
      publishSample({ sessionNum: 0 });
      const activeLap = useLapTraceStore.getState().activeLap;

      publishSample({ sessionNum, lapDistPct: -1, sessionTime: -1 });
      await settle();
      publishSample({ sessionNum: 0 });
      await settle();
      expect(initialize).toHaveBeenCalledTimes(1);
      expect(useLapTraceStore.getState().activeLap).toBe(activeLap);

      // Keeping the previous identity must still detect a real change after
      // the initial unknown snapshot, even if the first valid frame differs.
      publishSample({ sessionNum, lapDistPct: -1, sessionTime: -1 });
      publishSample({ sessionNum: 1 });
      expect(initialize).toHaveBeenCalledTimes(2);
    }
  );

  it('loads the reference for the configured source', () => {
    const setReference = vi.spyOn(
      useLapTraceStore.getState(),
      'setReferenceFromSource'
    );
    renderHook(() => useLapTraceRecorder('manual'));

    expect(setReference).toHaveBeenCalledWith(mockBridge, 'manual');
  });

  it('reloads the reference when the source setting changes', () => {
    const setReference = vi.spyOn(
      useLapTraceStore.getState(),
      'setReferenceFromSource'
    );
    const { rerender } = renderHook(
      ({ source }) => useLapTraceRecorder(source),
      { initialProps: { source: 'best' as const } }
    );

    setReference.mockClear();
    rerender({ source: 'garage61' as unknown as 'best' });

    expect(setReference).toHaveBeenCalledWith(mockBridge, 'garage61');
  });

  it('resets the store on unmount so a stale lap does not survive', () => {
    const reset = vi.spyOn(useLapTraceStore.getState(), 'reset');
    const { unmount } = renderHook(() => useLapTraceRecorder('best'));

    setSession();
    unmount();

    expect(reset).toHaveBeenCalled();
  });

  it('stops recording after unmount', () => {
    const { unmount } = renderHook(() => useLapTraceRecorder('best'));
    setSession();
    unmount();

    expect(sampleCallback).toBeUndefined();

    const collect = vi.spyOn(useLapTraceStore.getState(), 'collectPlayerFrame');
    publishSample();

    expect(collect).not.toHaveBeenCalled();
  });
});
