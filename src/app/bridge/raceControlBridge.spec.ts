import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DashboardLayout } from '@irdashies/types';
import type { IncidentRuntimeHandle } from './raceControlBridge';
import type { Session } from '@irdashies/types';

const handlers = new Map<string, (...args: unknown[]) => unknown>();
const dashboardListeners = new Set<(dashboard: DashboardLayout) => void>();

vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) =>
      handlers.set(channel, handler)
    ),
  },
}));

vi.mock('./iracingSdk/setup', () => ({
  getCurrentBridge: vi.fn(() => undefined),
  onBridgeChanged: vi.fn(),
}));

vi.mock('../storage/incidentStorage', () => ({
  loadIncidents: vi.fn(() => Promise.resolve([])),
  clearIncidents: vi.fn(() => Promise.resolve()),
  pruneOldSessions: vi.fn(() => Promise.resolve()),
}));

vi.mock('../storage/dashboardEvents', () => ({
  onDashboardUpdated: vi.fn((listener: (d: DashboardLayout) => void) => {
    dashboardListeners.add(listener);
    return () => dashboardListeners.delete(listener);
  }),
}));

vi.mock('../logger', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const { setupRaceControlBridge, resolveCameraGroupNum } =
  await import('./raceControlBridge');
const { loadIncidents, clearIncidents, pruneOldSessions } =
  await import('../storage/incidentStorage');
const { getCurrentBridge, onBridgeChanged } =
  await import('./iracingSdk/setup');

const savedThresholds = {
  slowSpeedThreshold: 21,
  slowDurationSeconds: 1.5,
  impactDecelKmhPerSec: 200,
  impactMinSpeed: 25,
  offTrackDurationSeconds: 0.5,
  pitEntryDurationSeconds: 0.8,
  cooldownSeconds: 9,
};

const dashboardWith = (config: Record<string, unknown>) =>
  ({
    widgets: [{ id: 'gantry', enabled: true, config }],
  }) as unknown as DashboardLayout;

const createRuntime = () => {
  let sessionIdChanged: (id: string) => void = () => undefined;
  const runtime: IncidentRuntimeHandle = {
    onSession: vi.fn(),
    onFrame: vi.fn(),
    updateEnabled: vi.fn(),
    updateThresholds: vi.fn(),
    getCurrentSessionId: vi.fn(() => '1'),
    getTemporaryIncidents: vi.fn(() => []),
    clearTemporaryIncidents: vi.fn(),
    onSessionIdChanged: vi.fn((cb: (id: string) => void) => {
      sessionIdChanged = cb;
      return () => undefined;
    }),
  };
  return { runtime, changeSessionId: () => sessionIdChanged('2') };
};

const sessionWithGroups = (groups: { GroupNum: number; GroupName: string }[]) =>
  ({ CameraInfo: { Groups: groups } }) as unknown as Session;

describe('resolveCameraGroupNum', () => {
  const session = sessionWithGroups([
    { GroupNum: 12, GroupName: 'Chase' },
    { GroupNum: 13, GroupName: 'Far Chase' },
    { GroupNum: 18, GroupName: 'TV1' },
  ]);

  it('resolves a group name to its session-specific number', () => {
    expect(resolveCameraGroupNum(session, 'Far Chase')).toBe(13);
    expect(resolveCameraGroupNum(session, 'TV1')).toBe(18);
  });

  it('matches case and surrounding whitespace loosely', () => {
    expect(resolveCameraGroupNum(session, '  far chase ')).toBe(13);
  });

  it('returns 0 when the group is absent, so the camera is left alone', () => {
    // 0 is iRacing's "leave the camera group unchanged", not group index 0.
    expect(resolveCameraGroupNum(session, 'Helicopter')).toBe(0);
  });

  it('returns 0 when there is no session or no camera info yet', () => {
    expect(resolveCameraGroupNum(undefined, 'Far Chase')).toBe(0);
    expect(resolveCameraGroupNum({} as Session, 'Far Chase')).toBe(0);
  });

  it('returns 0 for an empty or missing group name', () => {
    expect(resolveCameraGroupNum(session, '')).toBe(0);
    expect(resolveCameraGroupNum(session, '   ')).toBe(0);
    expect(resolveCameraGroupNum(session, undefined)).toBe(0);
  });

  it('rejects a non-positive group number rather than passing it through', () => {
    const broken = sessionWithGroups([{ GroupNum: 0, GroupName: 'Far Chase' }]);
    expect(resolveCameraGroupNum(broken, 'Far Chase')).toBe(0);
  });
});

describe('setupRaceControlBridge', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    handlers.clear();
    dashboardListeners.clear();
  });

  it('applies the saved thresholds at startup instead of leaving detection on defaults', () => {
    const { runtime } = createRuntime();

    setupRaceControlBridge(
      runtime,
      dashboardWith({ ...savedThresholds, sessionRetention: 5 })
    );

    expect(runtime.updateThresholds).toHaveBeenCalledWith(
      expect.objectContaining(savedThresholds)
    );
    expect(runtime.updateEnabled).toHaveBeenCalledWith(true);
  });

  it('runs detection for the broadcast events overlay without the Gantry', () => {
    const { runtime } = createRuntime();
    const dashboard = dashboardWith(savedThresholds);

    setupRaceControlBridge(runtime, {
      ...dashboard,
      widgets: [
        { ...dashboard.widgets[0], enabled: false },
        { id: 'broadcastevents', enabled: true, config: {} },
      ],
    } as unknown as DashboardLayout);

    expect(runtime.updateEnabled).toHaveBeenCalledWith(true);
  });

  it('applies the saved retention at startup', async () => {
    const { runtime } = createRuntime();

    setupRaceControlBridge(
      runtime,
      dashboardWith({ ...savedThresholds, sessionRetention: 5 })
    );
    expect(pruneOldSessions).toHaveBeenCalledWith(5);
  });

  it('does not prune when the runtime clears its session id', () => {
    const { runtime } = createRuntime();
    setupRaceControlBridge(runtime);
    const listener = vi.mocked(runtime.onSessionIdChanged).mock.calls[0][0];

    listener('');

    expect(pruneOldSessions).not.toHaveBeenCalled();
  });

  it('applies saved thresholds and prunes immediately when the active dashboard changes', () => {
    const { runtime } = createRuntime();
    setupRaceControlBridge(
      runtime,
      dashboardWith({ ...savedThresholds, sessionRetention: 5 })
    );
    vi.mocked(runtime.updateThresholds).mockClear();
    vi.mocked(pruneOldSessions).mockClear();

    dashboardListeners.forEach((listener) =>
      listener(
        dashboardWith({
          ...savedThresholds,
          cooldownSeconds: 3,
          sessionRetention: 20,
        })
      )
    );
    expect(runtime.updateThresholds).toHaveBeenCalledWith(
      expect.objectContaining({ cooldownSeconds: 3 })
    );
    expect(pruneOldSessions).toHaveBeenCalledWith(20);
  });

  it('keeps the detector defaults when the saved config is malformed', () => {
    const { runtime } = createRuntime();

    setupRaceControlBridge(
      runtime,
      dashboardWith({ slowSpeedThreshold: 'fast', sessionRetention: 'all' })
    );

    expect(runtime.updateThresholds).not.toHaveBeenCalled();
  });

  it.each([
    ['zero', { ...savedThresholds, offTrackDurationSeconds: 0 }],
    ['negative', { ...savedThresholds, slowDurationSeconds: -1 }],
    ['below the minimum', { ...savedThresholds, impactDecelKmhPerSec: 10 }],
    ['excessive', { ...savedThresholds, impactDecelKmhPerSec: 1_000_000_000 }],
  ])('rejects %s thresholds in dashboard updates', (_label, thresholds) => {
    const { runtime } = createRuntime();
    setupRaceControlBridge(runtime);

    dashboardListeners.forEach((listener) =>
      listener(dashboardWith(thresholds))
    );

    expect(runtime.updateThresholds).not.toHaveBeenCalled();
  });

  it('accepts fractional durations, which frame counts could not express', () => {
    const { runtime } = createRuntime();
    setupRaceControlBridge(runtime);

    const thresholds = { ...savedThresholds, offTrackDurationSeconds: 0.35 };
    dashboardListeners.forEach((listener) =>
      listener(dashboardWith(thresholds))
    );

    expect(runtime.updateThresholds).toHaveBeenCalledWith(
      expect.objectContaining({ offTrackDurationSeconds: 0.35 })
    );
  });

  it('does nothing when the dashboard has no gantry widget', () => {
    const { runtime } = createRuntime();

    setupRaceControlBridge(runtime, {
      widgets: [],
    } as unknown as DashboardLayout);

    expect(runtime.updateThresholds).not.toHaveBeenCalled();
    expect(runtime.updateEnabled).toHaveBeenCalledWith(false);
  });

  it('does not read or clear incident storage without a session id', async () => {
    const { runtime } = createRuntime();
    vi.mocked(runtime.getCurrentSessionId).mockReturnValue('');
    setupRaceControlBridge(runtime);

    expect(handlers.get('raceControl:getIncidents')?.({})).toEqual({
      sessionId: '',
      incidents: [],
    });
    expect(handlers.get('raceControl:clearIncidents')?.({})).toBeUndefined();
    expect(loadIncidents).not.toHaveBeenCalled();
    expect(clearIncidents).not.toHaveBeenCalled();
  });

  it('isolates zero-ID reads and clears from incident files and retention', async () => {
    const { runtime } = createRuntime();
    setupRaceControlBridge(runtime);
    vi.mocked(runtime.getCurrentSessionId).mockReturnValue('0');
    expect(handlers.get('raceControl:getIncidents')?.({})).toEqual({
      sessionId: '0',
      incidents: [],
    });
    handlers.get('raceControl:clearIncidents')?.({});
    vi.mocked(runtime.getCurrentSessionId).mockReturnValue('live:2');
    const changed = vi.mocked(runtime.onSessionIdChanged).mock.calls[0][0];
    changed('live:2');
    expect(handlers.get('raceControl:getIncidents')?.({})).toEqual({
      sessionId: 'live:2',
      incidents: [],
    });
    handlers.get('raceControl:clearIncidents')?.({});
    expect(runtime.getTemporaryIncidents).toHaveBeenCalledOnce();
    expect(runtime.clearTemporaryIncidents).toHaveBeenCalledOnce();
    expect(loadIncidents).not.toHaveBeenCalled();
    expect(clearIncidents).not.toHaveBeenCalled();
    expect(pruneOldSessions).not.toHaveBeenCalled();
  });

  it('drops an incident file read when a different event starts', async () => {
    const { runtime } = createRuntime();
    setupRaceControlBridge(runtime);
    const pending = handlers.get('raceControl:getIncidents')?.({});
    vi.mocked(runtime.getCurrentSessionId).mockReturnValue('live:1');
    await expect(pending).resolves.toEqual({ sessionId: '', incidents: [] });
  });

  it('hides and protects the archive while a replay irDashies did not record is loaded', async () => {
    const { runtime } = createRuntime();
    let readable = false;
    setupRaceControlBridge(runtime, undefined, {
      canReadArchive: () => readable,
    });

    expect(handlers.get('raceControl:getIncidents')?.({})).toEqual({
      sessionId: '1',
      incidents: [],
    });
    expect(handlers.get('raceControl:clearIncidents')?.({})).toBeUndefined();
    expect(loadIncidents).not.toHaveBeenCalled();
    expect(clearIncidents).not.toHaveBeenCalled();

    readable = true;
    await handlers.get('raceControl:getIncidents')?.({});
    expect(loadIncidents).toHaveBeenCalledWith('1');
  });
});

describe('camera group across a bridge change', () => {
  /**
   * A fake SDK bridge. onSessionData is captured rather than invoked, so a test
   * can decide whether the new bridge has published a session yet.
   */
  const createBridge = () => {
    let publishSession: ((session: Session) => void) | undefined;
    return {
      bridge: {
        onSessionData: vi.fn((cb: (session: Session) => void) => {
          publishSession = cb;
          return () => undefined;
        }),
        onTelemetry: vi.fn(() => () => undefined),
        changeCameraNumber: vi.fn(),
        triggerReplaySessionSearch: vi.fn(),
      },
      publishSession: (session: Session) => publishSession?.(session),
    };
  };

  beforeEach(() => {
    vi.clearAllMocks();
    handlers.clear();
    dashboardListeners.clear();
  });

  it('blocks replay jumps while the scanner controls playback', () => {
    const { runtime } = createRuntime();
    const { bridge } = createBridge();
    vi.mocked(getCurrentBridge).mockReturnValue(
      bridge as unknown as ReturnType<typeof getCurrentBridge>
    );
    setupRaceControlBridge(runtime, undefined, undefined, () => false);
    handlers.get('raceControl:replayPitStop')?.(
      {},
      { sessionNum: 2, sessionTime: 1000, carNumber: '7' },
      5
    );
    expect(bridge.changeCameraNumber).not.toHaveBeenCalled();
    expect(bridge.triggerReplaySessionSearch).not.toHaveBeenCalled();
  });
  it('does not carry a camera group across a bridge swap', () => {
    // Camera group numbers are session-specific. After the bridge is replaced -
    // toggling demo mode, or the SDK reconnecting - the old session must not be
    // used to resolve them, or the wrong camera is selected.
    const { runtime } = createRuntime();
    const first = createBridge();
    vi.mocked(getCurrentBridge).mockReturnValue(
      first.bridge as unknown as ReturnType<typeof getCurrentBridge>
    );

    setupRaceControlBridge(
      runtime,
      dashboardWith({ incidentCameraGroup: 'Far Chase' })
    );
    first.publishSession(
      sessionWithGroups([{ GroupNum: 13, GroupName: 'Far Chase' }])
    );

    const pitStop = { sessionNum: 2, sessionTime: 1000, carNumber: '7' };

    // The first bridge resolves the group normally.
    handlers.get('raceControl:replayPitStop')?.({}, pitStop, 5);
    expect(first.bridge.changeCameraNumber).toHaveBeenCalledWith('7', 13, 0);

    // Swap the bridge and re-wire, without the new one publishing a session.
    const second = createBridge();
    vi.mocked(getCurrentBridge).mockReturnValue(
      second.bridge as unknown as ReturnType<typeof getCurrentBridge>
    );
    const rewire = vi.mocked(onBridgeChanged).mock.calls[0]?.[0] as () => void;
    rewire();

    handlers.get('raceControl:replayPitStop')?.({}, pitStop, 5);

    // Group 0 means "leave the camera alone", which is the safe fallback.
    expect(second.bridge.changeCameraNumber).toHaveBeenCalledWith('7', 0, 0);
  });

  it('focuses a driver on the camera group already selected, not the incident camera', () => {
    const { runtime } = createRuntime();
    const sdk = createBridge();
    vi.mocked(getCurrentBridge).mockReturnValue(
      sdk.bridge as unknown as ReturnType<typeof getCurrentBridge>
    );
    setupRaceControlBridge(
      runtime,
      dashboardWith({ incidentCameraGroup: 'Far Chase' })
    );
    sdk.publishSession(
      sessionWithGroups([
        { GroupNum: 13, GroupName: 'Far Chase' },
        { GroupNum: 18, GroupName: 'TV1' },
      ])
    );

    handlers.get('raceControl:switchCamera')?.({}, 18);
    handlers.get('raceControl:focusDriver')?.({}, '07');

    expect(sdk.bridge.changeCameraNumber).toHaveBeenLastCalledWith('07', 0, 0);
  });

  it('replays a pit stop on Far Chase whatever the incident camera is', () => {
    const { runtime } = createRuntime();
    const sdk = createBridge();
    vi.mocked(getCurrentBridge).mockReturnValue(
      sdk.bridge as unknown as ReturnType<typeof getCurrentBridge>
    );
    setupRaceControlBridge(
      runtime,
      dashboardWith({ incidentCameraGroup: 'TV1' })
    );
    sdk.publishSession(
      sessionWithGroups([
        { GroupNum: 13, GroupName: 'Far Chase' },
        { GroupNum: 18, GroupName: 'TV1' },
      ])
    );

    handlers.get('raceControl:replayPitStop')?.(
      {},
      { sessionNum: 2, sessionTime: 1000, carNumber: '7', carIdx: 3 },
      5
    );

    expect(sdk.bridge.changeCameraNumber).toHaveBeenCalledWith('7', 13, 0);
    expect(sdk.bridge.triggerReplaySessionSearch).toHaveBeenCalledWith(
      2,
      995000
    );
  });
});

describe('switchCamera', () => {
  const session = {
    CameraInfo: {
      Groups: [
        { GroupNum: 1, GroupName: 'Nose' },
        { GroupNum: 9, GroupName: 'Custom Blimp' },
      ],
    },
    DriverInfo: {
      DriverCarIdx: 0,
      Drivers: [
        { CarIdx: 0, CarNumber: '42' },
        { CarIdx: 3, CarNumber: '07' },
      ],
    },
  } as unknown as Session;

  const setup = (published: Session | null = session) => {
    let publishSession: ((session: Session) => void) | undefined;
    let publishFrame: ((frame: unknown) => void) | undefined;
    const bridge = {
      onSessionData: vi.fn((cb: (session: Session) => void) => {
        publishSession = cb;
        return () => undefined;
      }),
      onTelemetry: vi.fn((cb: (frame: unknown) => void) => {
        publishFrame = cb;
        return () => undefined;
      }),
      changeCameraNumber: vi.fn(),
    };
    vi.mocked(getCurrentBridge).mockReturnValue(
      bridge as unknown as ReturnType<typeof getCurrentBridge>
    );
    const { runtime } = createRuntime();
    setupRaceControlBridge(runtime);
    if (published) publishSession?.(published);
    return {
      bridge,
      runtime,
      watch: (carIdx: number) =>
        publishFrame?.({ CamCarIdx: { value: [carIdx] } }),
      switchCamera: (groupNum: unknown) =>
        handlers.get('raceControl:switchCamera')?.({}, groupNum),
    };
  };

  beforeEach(() => {
    vi.clearAllMocks();
    handlers.clear();
    dashboardListeners.clear();
  });

  it('switches the group and keeps the watched car', () => {
    const { bridge, runtime, switchCamera, watch } = setup();
    watch(3);

    switchCamera(9);

    expect(runtime.onFrame).toHaveBeenCalledOnce();
    expect(bridge.changeCameraNumber).toHaveBeenCalledWith('07', 9, 0);
  });

  it("falls back to the player's car before the camera reports a car", () => {
    const { bridge, switchCamera } = setup();

    switchCamera(1);

    expect(bridge.changeCameraNumber).toHaveBeenCalledWith('42', 1, 0);
  });

  it("falls back to the player's car when the watched car is not in the session", () => {
    const { bridge, switchCamera, watch } = setup();
    watch(30);

    switchCamera(1);

    expect(bridge.changeCameraNumber).toHaveBeenCalledWith('42', 1, 0);
  });

  it('ignores a group the session does not offer', () => {
    const { bridge, switchCamera } = setup();

    switchCamera(5);

    expect(bridge.changeCameraNumber).not.toHaveBeenCalled();
  });

  it.each([1.5, '1', null, Number.NaN, 0, -1])(
    'ignores the invalid group %s',
    (groupNum) => {
      const { bridge, switchCamera } = setup();

      switchCamera(groupNum);

      expect(bridge.changeCameraNumber).not.toHaveBeenCalled();
    }
  );

  it('ignores a switch before any session arrives', () => {
    const { bridge, switchCamera, watch } = setup(null);
    watch(3);

    switchCamera(9);

    expect(bridge.changeCameraNumber).not.toHaveBeenCalled();
  });

  it('ignores a switch when no car number can be found', () => {
    const noDrivers = {
      CameraInfo: session.CameraInfo,
      DriverInfo: { DriverCarIdx: 0, Drivers: [] },
    } as unknown as Session;
    const { bridge, switchCamera, watch } = setup(noDrivers);
    watch(3);

    switchCamera(9);

    expect(bridge.changeCameraNumber).not.toHaveBeenCalled();
  });

  it('forgets the watched car when the bridge is replaced', () => {
    const { bridge, switchCamera, watch } = setup();
    watch(3);
    const rewire = vi.mocked(onBridgeChanged).mock.calls[0]?.[0] as () => void;
    rewire();
    const session2 = bridge.onSessionData.mock.calls[1]?.[0] as (
      session: Session
    ) => void;
    session2(session);

    switchCamera(9);

    expect(bridge.changeCameraNumber).toHaveBeenCalledWith('42', 9, 0);
  });
});
