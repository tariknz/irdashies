import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IrSdkSourceBridge, Session } from '@irdashies/types';
import logger from '../../logger';
import type { OverlayManager } from '../../overlayManager';
import type { SessionLifecycle } from '../../sessionLifecycle';

/**
 * The LMU bridge's telemetry loop is the only thing that ever reports the sim
 * going away -- unlike the iRacing bridge, it has no running-state poll outside
 * the loop. These specs cover what the loop failing outright does, because that
 * is the path that decides whether a crashed LMU leaves the overlays (and the
 * auto-detector looking for another simulator) believing it is still alive.
 */

const sdkState = vi.hoisted(() => ({
  gameMode: 0,
  running: true,
  /** The session clock, so a spec can start a new session by setting it back. */
  currentET: 100,
  /** Makes a session read find nothing, as when the sim is mid-write. */
  sessionReadFails: false,
  /** Makes every shared-memory read throw, as a vanished mapping would. */
  readThrows: false,
  /** The grid a session poll reports, so a spec can choose its names. */
  drivers: [] as {
    id: number;
    name: string;
    control?: number;
    isPlayer?: boolean;
  }[],
  trackName: 'Test Track',
  serverName: 'Server A',
  session: 1,
  sectorFrames: [] as { sector: number; pct: number }[],
  scoringUpdates: 0,
  playerYaw: undefined as number | undefined,
}));

/**
 * Stands in for the whole rating feature: the client, its transport, its
 * ticket fetcher and its on-disk cache.
 *
 * All of those have their own specs. What is unverifiable anywhere but here is
 * the bridge's half of the contract -- which ids it hands over, that it reads
 * answers synchronously while building a snapshot, and that a rating arriving
 * after the fact still reaches the renderer.
 */
const ratingState = vi.hoisted(() => ({
  /** Captured so a spec can resolve a rating at a moment of its choosing. */
  onResolved: undefined as (() => void) | undefined,
  /** Every batch of ids the bridge asked about, in order. */
  requested: [] as string[][],
  get: vi.fn<(steamId: string) => undefined>(() => undefined),
  reset: vi.fn(),
  cache: {
    load: vi.fn(async () => undefined),
    flush: vi.fn(async () => undefined),
  },
  /** Set when the bridge chose the tape-backed client over the live one. */
  tapeClientBuilt: false,
  /** RACEOS_ENABLED as the bridge sees it; on, so the wiring stays covered. */
  enabled: true,
  /** Set when the bridge built the live client. */
  liveClientBuilt: false,
  /** Set when the bridge built the HTTPS transport or the ticket fetcher. */
  networkBuilt: false,
  /** LMU_LOCAL_RATINGS_ENABLED as the bridge sees it; on, as the app ships. */
  localEnabled: true,
  /** Set when the bridge built the local estimator instead. */
  localClientBuilt: false,
  /** The local estimator's synchronous lookup, so a spec can watch routing. */
  localGet: vi.fn<(driverName: string) => undefined>(() => undefined),
}));

/** Stands in for the saved nationalities, which have their own spec. */
const nationalityState = vi.hoisted(() => ({
  load: vi.fn(async () => undefined),
  get: vi.fn(() => undefined),
  learn: vi.fn(),
  flush: vi.fn(async () => undefined),
}));

/** Shared so a spec can read the arguments the session mapper was given. */
const mapSessionSpy = vi.hoisted(() =>
  vi.fn<(...args: unknown[]) => { drivers: []; DriverInfo: { Drivers: [] } }>(
    () => ({ drivers: [], DriverInfo: { Drivers: [] } })
  )
);

/**
 * The REST state the bridge would create for itself, held here so a spec can
 * bump its revision without any HTTP.
 */
const restState = vi.hoisted(() => ({
  transport: vi.fn<(path: string) => Promise<unknown>>(async () => ({
    ok: false,
    reason: 'refused',
  })),
  data: { revision: 0, cells: {}, session: {} as Record<string, unknown> },
  poller: {
    setActive: vi.fn(),
    invalidateOnce: vi.fn(),
    burst: vi.fn(),
    stop: vi.fn(),
  },
}));

const worldTrackState = vi.hoisted(() => ({
  map: null as unknown,
  setTrack: vi.fn(),
  restart: vi.fn(),
}));

const sessionRecordSpies = vi.hoisted(() => ({
  load: vi.fn<() => Promise<unknown>>(async () => null),
  save: vi.fn(),
  close: vi.fn(async () => undefined),
}));

const trackWidthSpies = vi.hoisted(() => ({
  setTrack: vi.fn(),
  update: vi.fn(),
  flush: vi.fn(),
  fillRoadEdges: vi.fn(() => false),
}));

/** Shared so the specs can observe how the bridge drives them. */
const recorderUpdate = vi.hoisted(() => vi.fn(() => null));
const recorderReset = vi.hoisted(() => vi.fn());
const lapDistanceSpies = vi.hoisted(() => ({
  create: vi.fn(() => ({ marker: 'lap-distance-state' })),
  reset: vi.fn(),
}));

const rawFrame = () => {
  if (sdkState.readThrows) throw new Error('shared memory read failed');
  const sectorFrame =
    sdkState.sectorFrames.length > 1
      ? sdkState.sectorFrames.shift()
      : sdkState.sectorFrames[0];
  return {
    running: sdkState.running,
    gameVersion: 1,
    trackName: sdkState.trackName,
    serverName: sdkState.serverName,
    gameMode: sdkState.gameMode,
    session: sdkState.session,
    gamePhase: 5,
    numVehicles: 2,
    activeVehicles: 2,
    playerVehicleIdx: 0,
    playerHasVehicle: true,
    currentET: sdkState.currentET,
    lapDist: 5000,
    speed: 0,
    speedLimiter: 0,
    unfilteredThrottle: 0,
    unfilteredBrake: 1,
    vehInPits: [0, 0],
    sectorFlags: new Uint8Array([0, 0, 0]),
    vehSector: [1, 1],
    vehLastSector1: [0, 0],
    vehLastSector2: [0, 0],
    vehLastLapTime: [0, 0],
    vehPosX: [0, 0],
    vehPosZ: [0, 0],
    ...(sectorFrame
      ? {
          currentSector: sectorFrame.sector,
          smoothedLapDistPct: sectorFrame.pct,
          scoringUpdates: (sdkState.scoringUpdates += 1),
        }
      : {}),
  };
};

vi.mock('../../lmu/native', () => ({
  NativeLmu: class {
    start = vi.fn(() => true);
    stop = vi.fn(() => true);
    isRunning = vi.fn(() => sdkState.running);
    read = vi.fn(rawFrame);
    readSession = vi.fn(() => ({
      ...rawFrame(),
      ...(sdkState.sessionReadFails ? { running: false } : {}),
      classes: [],
      drivers: sdkState.drivers,
    }));
  },
}));

// Only ever referenced as a type by the bridge, but stubbed so the spec does
// not drag the real window manager in.
vi.mock('../../overlayManager', () => ({ OverlayManager: vi.fn() }));

vi.mock('../../logger', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/irdashies-spec' },
}));

vi.mock('../../perfRunConfig', () => ({
  getPerfRunConfig: () => ({ enabled: false }),
}));

vi.mock('../../perfMetrics', () => ({
  TelemetryPerfMetrics: class {
    startReporting = vi.fn();
    stopReporting = vi.fn();
    markStart = vi.fn();
    markEnd = vi.fn();
    tick = vi.fn();
  },
}));

vi.mock('../../processors/processorRegistry', () => ({
  createDefaultProcessorHost: vi.fn(),
}));

// Keeps the track-map work off the filesystem.
vi.mock('../../lmu/trackMap', () => ({
  LmuTrackMapRecorder: class {
    reset = recorderReset;
    update = recorderUpdate;
  },
  LmuTrackMapStorage: class {
    load = vi.fn(() => null);
    save = vi.fn();
    restore = vi.fn(() => Promise.resolve());
    flush = vi.fn(() => Promise.resolve());
    close = vi.fn(() => Promise.resolve());
  },
}));

vi.mock('../../lmu/worldTrack', () => ({
  LmuWorldTrackStorage: class {
    load = vi.fn(() => null);
    restore = vi.fn(() => Promise.resolve());
    flush = vi.fn(() => Promise.resolve());
    close = vi.fn(() => Promise.resolve());
  },
  LmuWorldTrackSource: class {
    setTrack = worldTrackState.setTrack;
    restart = worldTrackState.restart;
    update = vi.fn(() => false);
    ensureStored = vi.fn();
    get source() {
      return worldTrackState.map === null ? null : 'cache';
    }
    get map() {
      return worldTrackState.map;
    }
    get fit() {
      return worldTrackState.map === null
        ? null
        : { ar: 0, ai: 1, tx: 0, ty: 0, mirrored: false, rmsM: 0 };
    }
    get wantsLiveTrack() {
      return worldTrackState.map === null;
    }
  },
  worldTrackFitsLap: () => false,
  parseLmuWorldTrack: () => undefined,
}));

// Keeps the last session off the filesystem.
vi.mock('../../lmu/sessionRecordStore', () => ({
  LmuSessionRecordStore: class {
    load = sessionRecordSpies.load;
    save = sessionRecordSpies.save;
    close = sessionRecordSpies.close;
  },
}));

vi.mock('../../lmu/bundledTrackGeometry', () => ({
  defaultLmuTrackGeometry: () => ({
    worldTrack: () => null,
    trackWidth: () => null,
    sectorBoundaries: () => null,
  }),
}));

vi.mock('../../lmu/trackWidth', () => ({
  LmuTrackWidth: class {
    setTrack = trackWidthSpies.setTrack;
    update = trackWidthSpies.update;
    flush = trackWidthSpies.flush;
    fillRoadEdges = trackWidthSpies.fillRoadEdges;
  },
}));

// Mapping is covered by its own specs; here it only has to not be the thing
// that throws.
vi.mock('../../lmu/mapTelemetry', () => ({
  mapLmuTelemetry: (raw: { smoothedLapDistPct?: number }) => ({
    ...(raw.smoothedLapDistPct === undefined
      ? {}
      : { LapDistPct: { value: [raw.smoothedLapDistPct] } }),
    ...(sdkState.playerYaw === undefined
      ? {}
      : { LmuPlayerYaw: { value: [sdkState.playerYaw] } }),
  }),
  mapLmuCarLeftRight: () => 0,
}));

// The estimator has its own specs; here only the bridge's use of it matters --
// that it is threaded into the mapper and reset at the right moments.
vi.mock('../../lmu/lapDistance', () => ({
  createLmuLapDistanceState: lapDistanceSpies.create,
  resetLmuLapDistanceState: lapDistanceSpies.reset,
}));

vi.mock('../../lmu/mapSession', () => ({
  mapLmuSession: mapSessionSpy,
}));

// The rating client and its IO have their own specs; here only the bridge's
// use of them matters.
vi.mock('../../lmu/raceos/enabled', () => ({
  get RACEOS_ENABLED() {
    return ratingState.enabled;
  },
}));

vi.mock('../../lmu/raceos/client', () => ({
  createRaceosClient: (options: { onResolved?: () => void }) => {
    ratingState.onResolved = options.onResolved;
    ratingState.liveClientBuilt = true;
    return {
      get: ratingState.get,
      request: (steamIds: readonly string[]) => {
        ratingState.requested.push([...steamIds]);
      },
      reset: ratingState.reset,
    };
  },
}));

vi.mock('../../lmu/raceos/httpsJson', () => ({
  createRaceosTransport: () => {
    ratingState.networkBuilt = true;
    return vi.fn();
  },
}));

vi.mock('../../lmu/raceos/ticket', () => ({
  createTicketFetcher: () => {
    ratingState.networkBuilt = true;
    return vi.fn();
  },
}));

// The local estimator has its own specs; only the bridge's choice of it and
// the routing of lookups are covered here.
vi.mock('../../lmu/localRatings/enabled', () => ({
  get LMU_LOCAL_RATINGS_ENABLED() {
    return ratingState.localEnabled;
  },
}));

vi.mock('../../lmu/localRatings/client', () => ({
  createLmuLocalRatingClient: (options: { onResolved?: () => void }) => {
    ratingState.localClientBuilt = true;
    ratingState.onResolved = options.onResolved;
    return {
      get: ratingState.localGet,
      request: () => undefined,
      reset: () => undefined,
      load: async () => undefined,
    };
  },
}));

// Keeps the rating cache off the filesystem.
vi.mock('../../storage/driverRatings', () => ({
  createDriverRatingCache: () => ratingState.cache,
}));

// Keeps the saved nationalities off the filesystem.
vi.mock('../../storage/lmuNationalities', () => ({
  getLmuNationalities: () => nationalityState,
}));

vi.mock('../../lmu/raceos/tapeRatings', () => ({
  createLmuTapeRatingClient: () => {
    ratingState.tapeClientBuilt = true;
    return {
      get: ratingState.get,
      request: () => undefined,
      reset: ratingState.reset,
    };
  },
}));

vi.mock('../../lmu/sessionSignature', () => ({
  lmuSessionSignature: () => 'signature',
  // Constant too, so the roster gate sees a grid that never changes and never
  // holds a rebuild back. The gate has its own specs; here it must only not
  // be the thing that interferes.
  lmuRosterSignature: () => 'roster',
}));

// The poller has its own specs; here only the bridge's use of it matters --
// that it is started and stopped at the right moments, and that a revision
// bump forces a session republish.
vi.mock('../../lmu/rest/state', () => ({
  createLmuRestData: () => restState.data,
  resetLmuRestData: vi.fn(),
}));

vi.mock('../../lmu/rest/poller', () => ({
  createLmuRestPoller: () => restState.poller,
}));

vi.mock('../../lmu/rest/httpJson', () => ({
  createLmuRestTransport: () => restState.transport,
}));

const createOverlayManager = () =>
  ({
    onOverlayReady: vi.fn(),
    publishMessage: vi.fn(),
    publishMessageToOverlay: vi.fn(),
    clearLatestSessionData: vi.fn(),
    hasTelemetryInspectorSubscribers: vi.fn(() => false),
  }) as unknown as OverlayManager;

const createLifecycle = () =>
  ({
    _onEnter: vi.fn(),
    _onDisconnect: vi.fn(),
    _onTelemetry: vi.fn(),
    _onSession: vi.fn(),
  }) as unknown as SessionLifecycle;

const runningStatesPublished = (overlayManager: OverlayManager) =>
  vi
    .mocked(overlayManager.publishMessage)
    .mock.calls.filter(([channel]) => channel === 'runningState')
    .map(([, value]) => value);

describe('publishLmuSDKEvents when stopped', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sdkState.running = true;
    sdkState.readThrows = false;
  });

  it('resets the shared lifecycle once, synchronously, when stopped mid-session', async () => {
    const lifecycle = createLifecycle();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(createOverlayManager(), lifecycle);
    await vi.waitFor(() => expect(lifecycle._onEnter).toHaveBeenCalled());

    bridge.stop();
    expect(lifecycle._onDisconnect).toHaveBeenCalledOnce();
    bridge.stop();
    expect(lifecycle._onDisconnect).toHaveBeenCalledOnce();
  });

  it('leaves the lifecycle alone when LMU never ran', async () => {
    sdkState.running = false;
    const lifecycle = createLifecycle();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(createOverlayManager(), lifecycle);

    bridge.stop();
    expect(lifecycle._onEnter).not.toHaveBeenCalled();
    expect(lifecycle._onDisconnect).not.toHaveBeenCalled();
  });

  it('stays out of the lifecycle when a running-state listener stops it as LMU starts', async () => {
    sdkState.running = false;
    const lifecycle = createLifecycle();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(createOverlayManager(), lifecycle);
    let stoppedOnStart = false;
    bridge.onRunningState((running) => {
      if (!running) return;
      stoppedOnStart = true;
      bridge.stop();
    });

    sdkState.running = true;
    await vi.waitFor(() => expect(stoppedOnStart).toBe(true), {
      timeout: 5000,
    });
    // Time for the stopped iteration to have run on, had it not broken off.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(lifecycle._onEnter).not.toHaveBeenCalled();
    expect(lifecycle._onTelemetry).not.toHaveBeenCalled();
  });

  it('does not leave it twice after a failure already released it', async () => {
    const lifecycle = createLifecycle();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(createOverlayManager(), lifecycle);
    await vi.waitFor(() => expect(lifecycle._onEnter).toHaveBeenCalled());
    sdkState.readThrows = true;
    await vi.waitFor(() => expect(lifecycle._onDisconnect).toHaveBeenCalled());

    bridge.stop();
    expect(lifecycle._onDisconnect).toHaveBeenCalledOnce();
  });
});

describe('publishLmuSDKEvents when the telemetry loop fails', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sdkState.running = true;
    sdkState.readThrows = false;
  });

  it('reports the sim as no longer running', async () => {
    // Otherwise a crash mid-session leaves the overlays on a running state
    // that nothing will ever correct, and auto-detect never looks elsewhere.
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    const observed: boolean[] = [];
    bridge.onRunningState((value) => observed.push(value));
    await vi.waitFor(() => expect(observed).toContain(true));

    sdkState.readThrows = true;

    await vi.waitFor(() => expect(observed).toContain(false));
    expect(runningStatesPublished(overlayManager)).toContain(false);
    bridge.stop();
  });

  it('releases the session it was holding', async () => {
    const overlayManager = createOverlayManager();
    const lifecycle = createLifecycle();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager, lifecycle);

    await vi.waitFor(() => expect(lifecycle._onEnter).toHaveBeenCalled());
    sdkState.readThrows = true;

    await vi.waitFor(() => expect(lifecycle._onDisconnect).toHaveBeenCalled());
    // New overlay windows opened after the crash must not be seeded with the
    // dead session's data.
    expect(overlayManager.clearLatestSessionData).toHaveBeenCalled();
    bridge.stop();
  });

  it('stays quiet when it fails before the sim was ever seen running', async () => {
    // The guard is on lastRunningState rather than the loop's own wasRunning,
    // so a bridge that never connected must not announce a disconnect it never
    // had.
    sdkState.running = false;
    sdkState.readThrows = true;
    const overlayManager = createOverlayManager();
    const lifecycle = createLifecycle();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager, lifecycle);

    const { default: logger } = await import('../../logger');
    await vi.waitFor(() =>
      expect(logger.error).toHaveBeenCalledWith(
        '[lmuSdkBridge] Telemetry loop failed',
        expect.anything()
      )
    );

    expect(lifecycle._onDisconnect).not.toHaveBeenCalled();
    expect(overlayManager.clearLatestSessionData).not.toHaveBeenCalled();
    // Only the seeded false from construction: publishRunningState must not
    // announce a change that did not happen.
    expect(runningStatesPublished(overlayManager)).toEqual([false]);
    bridge.stop();
  });
});

describe('publishLmuSDKEvents lap-distance wiring', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sdkState.running = true;
    sdkState.readThrows = false;
    recorderUpdate.mockReturnValue(null);
  });

  it('feeds the track-map recorder the reconstructed fraction', async () => {
    // The recorder samples on lap distance, and raw scoring only steps at
    // 5 Hz, so without the smoothed value it collects about one point in
    // thirteen and never reaches the minimum a map needs. It therefore has to
    // run below the frame build, consuming it.
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() => expect(recorderUpdate).toHaveBeenCalled());
    expect(recorderUpdate.mock.calls[0]).toHaveLength(2);

    bridge.stop();
  });

  it('threads the estimator state into the mapper', async () => {
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    // One integrator for the life of the bridge, not one per frame -- it is
    // what carries the anchor between polls.
    await vi.waitFor(() => expect(recorderUpdate).toHaveBeenCalled());
    expect(lapDistanceSpies.create).toHaveBeenCalledTimes(1);

    bridge.stop();
  });

  it('does not re-anchor the estimator while holding through a dropout', async () => {
    // The grace path exists to survive a transient dropout. Resetting there
    // would drop the estimate back to the frozen scoring value on every blip;
    // under MAX_BACKWARD_M that reads as a dropped sample rather than a
    // reversal, so it would cost resolution silently.
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    const observed: boolean[] = [];
    bridge.onRunningState((value) => observed.push(value));
    await vi.waitFor(() => expect(observed).toContain(true));
    // One reset has already happened: the first frame is a track change, from
    // the empty starting name, which is a genuine discontinuity.
    const resetsAfterStartup = lapDistanceSpies.reset.mock.calls.length;

    // Frames stop arriving, but well inside LMU_DISCONNECT_GRACE_MS.
    sdkState.running = false;
    await vi.waitFor(() =>
      expect(
        vi
          .mocked(overlayManager.publishMessage)
          .mock.calls.some(([channel]) => channel === 'runningState')
      ).toBe(true)
    );

    // Still held: no disconnect was confirmed, so no re-anchor.
    expect(observed).not.toContain(false);
    expect(lapDistanceSpies.reset.mock.calls.length).toBe(resetsAfterStartup);

    bridge.stop();
  });
});

/**
 * The gate that makes REST-sourced session values visible at all.
 *
 * lmuSessionSignature only sees shared memory, so a value arriving from the
 * REST API changes nothing it hashes. The signature is pinned to a constant in
 * this file's mocks, which means a second sessionData publish here can only
 * come from the revision gate -- exactly the silent failure this guards.
 */
describe('publishLmuSDKEvents and REST-sourced session values', () => {
  const sessionPublishCount = (overlayManager: OverlayManager) =>
    vi
      .mocked(overlayManager.publishMessage)
      .mock.calls.filter(([channel]) => channel === 'sessionData').length;

  beforeEach(() => {
    vi.clearAllMocks();
    sdkState.running = true;
    sdkState.readThrows = false;
    sdkState.sessionReadFails = false;
    sdkState.currentET = 100;
    sdkState.session = 1;
    sdkState.serverName = 'Server A';
    sdkState.gameMode = 0;
    restState.data.revision = 0;
    restState.data.session = {};
    worldTrackState.map = null;
    sdkState.playerYaw = undefined;
  });

  it('asks for the world track once LMU is up, reading the body afresh', async () => {
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() =>
      expect(restState.poller.burst).toHaveBeenCalledWith(
        'watch-trackmap',
        expect.objectContaining({ delayMs: 0, rereadBody: true })
      )
    );
    expect(worldTrackState.setTrack).toHaveBeenCalledWith(
      rawFrame().trackName,
      rawFrame().lapDist
    );
    bridge.stop();
  });

  it('publishes the cached world track ahead of the bundled map', async () => {
    const worldMap = { marker: 'world track' };
    worldTrackState.map = worldMap;
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() => expect(sessionPublishCount(overlayManager)).toBe(1));
    expect(mapSessionSpy.mock.calls.at(-1)?.[1]).toBe(worldMap);
    expect(restState.poller.burst).not.toHaveBeenCalledWith(
      'watch-trackmap',
      expect.anything()
    );
    bridge.stop();
  });

  it('sends the session with a new map before any radar frame placed on it', async () => {
    const firstMap = { marker: 'first world track' };
    const nextMap = { marker: 'next world track' };
    worldTrackState.map = firstMap;
    sdkState.playerYaw = 0;
    const events: string[] = [];
    const overlayManager = createOverlayManager();
    vi.mocked(overlayManager.publishMessage).mockImplementation((channel) => {
      if (channel === 'sessionData') {
        events.push(
          mapSessionSpy.mock.calls.at(-1)?.[1] === nextMap
            ? 'session'
            : 'old session'
        );
      }
    });
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);
    bridge.onTelemetry((telemetry) => {
      const frame = (telemetry as { LmuRadarMapFrame?: { value: number[] } })
        .LmuRadarMapFrame;
      if (frame?.value.length) events.push('frame');
    });
    await vi.waitFor(() => expect(events).toContain('frame'));

    events.length = 0;
    worldTrackState.map = nextMap;
    sdkState.trackName = 'Next Track';
    try {
      await vi.waitFor(() => expect(events).toContain('frame'), {
        timeout: 5000,
      });
      expect(events.indexOf('session')).toBeGreaterThanOrEqual(0);
      expect(events.indexOf('session')).toBeLessThan(events.indexOf('frame'));
    } finally {
      sdkState.trackName = 'Test Track';
      bridge.stop();
    }
  });

  it('learns the track width against the world track and saves it on stop', async () => {
    const worldMap = { marker: 'world track' };
    worldTrackState.map = worldMap;
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() =>
      expect(trackWidthSpies.update).toHaveBeenCalledWith(
        expect.objectContaining({ map: worldMap, cacheable: true })
      )
    );
    expect(trackWidthSpies.setTrack).toHaveBeenCalledWith(rawFrame().trackName);
    expect(trackWidthSpies.setTrack.mock.invocationCallOrder[0]).toBeLessThan(
      worldTrackState.setTrack.mock.invocationCallOrder[0]
    );
    expect(trackWidthSpies.flush).not.toHaveBeenCalled();
    bridge.stop();
    expect(trackWidthSpies.flush).toHaveBeenCalledTimes(1);
  });

  it('learns the track width without caching it on a fitted bundled map', async () => {
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() =>
      expect(trackWidthSpies.update).toHaveBeenCalledWith(
        expect.objectContaining({ cacheable: false })
      )
    );
    bridge.stop();
  });

  it('republishes the session when only the REST revision moved', async () => {
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() => expect(sessionPublishCount(overlayManager)).toBe(1));
    const afterFirst = sessionPublishCount(overlayManager);

    restState.data.session = { timeScale: 6 };
    restState.data.revision += 1;

    await vi.waitFor(() =>
      expect(sessionPublishCount(overlayManager)).toBeGreaterThan(afterFirst)
    );
    bridge.stop();
  });

  it('shows the saved nationalities, republishing once they are read', async () => {
    let read: (value: undefined) => void = () => undefined;
    nationalityState.load.mockReturnValueOnce(
      new Promise<undefined>((resolve) => (read = resolve))
    );
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() => expect(sessionPublishCount(overlayManager)).toBe(1));
    expect(mapSessionSpy.mock.calls.at(-1)?.[6]).toBe(nationalityState.get);

    read(undefined);
    await vi.waitFor(() => expect(sessionPublishCount(overlayManager)).toBe(2));
    expect(nationalityState.flush).not.toHaveBeenCalled();
    bridge.stop();
    expect(nationalityState.flush).toHaveBeenCalledOnce();
  });

  it('shows the player the nationality in their LMU profile, unsaved', async () => {
    restState.transport.mockResolvedValueOnce({
      ok: true,
      body: '{"name":"Ada Lovelace","nationality":"US"}',
    });
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() =>
      expect(mapSessionSpy.mock.calls.at(-1)?.[7]).toBe('US')
    );
    expect(nationalityState.learn).not.toHaveBeenCalled();
    bridge.stop();
  });

  it('saves the nationalities of each new answer once', async () => {
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);
    await vi.waitFor(() => expect(sessionPublishCount(overlayManager)).toBe(1));
    expect(nationalityState.learn).not.toHaveBeenCalled();

    const nationalities = { 'Ada Lovelace': 'GB' };
    restState.data.session = { nationalities };
    restState.data.revision += 1;
    await vi.waitFor(() =>
      expect(nationalityState.learn).toHaveBeenCalledWith(nationalities)
    );

    // Another setting changes, then LMU goes away: neither is an answer.
    const published = sessionPublishCount(overlayManager);
    restState.data.session = { nationalities, timeScale: 6 };
    restState.data.revision += 1;
    await vi.waitFor(() =>
      expect(sessionPublishCount(overlayManager)).toBeGreaterThan(published)
    );
    restState.data.session = {};
    restState.data.revision += 1;
    await vi.waitFor(() =>
      expect(sessionPublishCount(overlayManager)).toBeGreaterThan(published + 1)
    );
    expect(nationalityState.learn).toHaveBeenCalledOnce();
    bridge.stop();
  });

  it('does not republish while the revision is unchanged', async () => {
    // The other half of the gate: it must not force a rebuild every poll, or
    // a whole-object broadcast rides along with it at the poll rate.
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() => expect(sessionPublishCount(overlayManager)).toBe(1));

    await new Promise((resolve) => setTimeout(resolve, 60));

    expect(sessionPublishCount(overlayManager)).toBe(1);
    bridge.stop();
  });

  it('republishes the session when the session identity moves', async () => {
    // A server starting its next practice sets the clock back and changes
    // nothing the signature hashes. The frame takes the new id at once, so the snapshot
    // must be rebuilt or its SubSessionID keeps naming the old session.
    sdkState.currentET = 100;
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() => expect(sessionPublishCount(overlayManager)).toBe(1));

    sdkState.currentET = 0;

    await vi.waitFor(() =>
      expect(sessionPublishCount(overlayManager)).toBeGreaterThan(1)
    );
    bridge.stop();
  });

  it('publishes a new session at once, ahead of its first frame', async () => {
    const overlayManager = createOverlayManager();
    const lifecycle = createLifecycle();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const order: string[] = [];
    vi.mocked(lifecycle._onSession).mockImplementation(() => {
      order.push('session');
    });
    vi.mocked(lifecycle._onTelemetry).mockImplementation(() => {
      order.push('frame');
    });
    const bridge = await publishLmuSDKEvents(overlayManager, lifecycle);
    // The snapshot opens the run too: no frame goes out before its session.
    await vi.waitFor(() => expect(order.length).toBeGreaterThan(3));
    expect(order[0]).toBe('session');
    // With its number, which the lifecycle needs before the first frame.
    expect(lifecycle._onSession).toHaveBeenLastCalledWith(expect.anything(), 1);

    // Between two polls, so waiting for the next one would let frames through.
    await new Promise((resolve) => setTimeout(resolve, 100));
    order.length = 0;
    const info = vi.mocked(logger.info);
    info.mockImplementation((message: unknown) => {
      if (String(message).includes('New session (clock)')) order.push('change');
    });
    sdkState.currentET = 0;
    await vi.waitFor(() => expect(order).toContain('change'));
    await vi.waitFor(() => expect(order.at(-1)).toBe('frame'));
    info.mockReset();

    const at = order.indexOf('change');
    expect(order.slice(at, at + 3)).toEqual(['change', 'session', 'frame']);
    bridge.stop();
  });

  it('publishes a snapshot ahead of the first frame when LMU has no track yet', async () => {
    sdkState.trackName = '';
    const lifecycle = createLifecycle();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const order: string[] = [];
    vi.mocked(lifecycle._onSession).mockImplementation(() => {
      order.push('session');
    });
    vi.mocked(lifecycle._onTelemetry).mockImplementation(() => {
      order.push('frame');
    });
    const bridge = await publishLmuSDKEvents(createOverlayManager(), lifecycle);
    await vi.waitFor(() => expect(order.length).toBeGreaterThan(3));
    bridge.stop();
    sdkState.trackName = 'Test Track';

    expect(order[0]).toBe('session');
    expect(vi.mocked(logger.info)).toHaveBeenCalledWith(
      expect.stringMatching(/^\[lmuSdkBridge\] No track yet; id=\d+$/)
    );
    // Nothing learned yet, so nothing is restarted for it.
    expect(worldTrackState.restart).not.toHaveBeenCalled();
  });

  it('holds the frames of a new session until its snapshot is out', async () => {
    const lifecycle = createLifecycle();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const order: string[] = [];
    vi.mocked(lifecycle._onSession).mockImplementation(() => {
      order.push('session');
    });
    vi.mocked(lifecycle._onTelemetry).mockImplementation(() => {
      order.push('frame');
    });
    const bridge = await publishLmuSDKEvents(createOverlayManager(), lifecycle);
    await vi.waitFor(() => expect(order.length).toBeGreaterThan(3));

    // Between two polls, so the telemetry read sees the change by itself.
    await new Promise((resolve) => setTimeout(resolve, 100));
    const info = vi.mocked(logger.info);
    info.mockImplementation((message: unknown) => {
      if (String(message).includes('New session (clock)')) order.push('change');
    });
    sdkState.sessionReadFails = true;
    sdkState.currentET = 0;
    await vi.waitFor(() => expect(order).toContain('change'));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(order.at(-1)).toBe('change');

    sdkState.sessionReadFails = false;
    await vi.waitFor(() => expect(order.at(-1)).toBe('frame'));
    info.mockReset();
    const at = order.indexOf('change');
    expect(order.slice(at, at + 3)).toEqual(['change', 'session', 'frame']);
    bridge.stop();
  });

  it('never publishes a later session under the id of the one before', async () => {
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const published: { track: string; id: number }[] = [];
    mapSessionSpy.mockImplementation((raw, _map, _rest, _rating, identity) => {
      published.push({
        track: (raw as { trackName: string }).trackName,
        id: (identity as { current(): number }).current(),
      });
      return { drivers: [], DriverInfo: { Drivers: [] } };
    });
    const bridge = await publishLmuSDKEvents(createOverlayManager());
    await vi.waitFor(() => expect(published).toHaveLength(1));

    await new Promise((resolve) => setTimeout(resolve, 100));
    let passedId = 0;
    const info = vi.mocked(logger.info);
    info.mockImplementation((message: unknown) => {
      const match = /New session \(clock\); id=(\d+)/.exec(String(message));
      if (!match) return;
      passedId = Number(match[1]);
      // The sim moves on right after the read that saw this session.
      sdkState.trackName = 'Later Track';
    });
    sdkState.currentET = 0;
    await vi.waitFor(() => expect(published.at(-1)?.track).toBe('Later Track'));
    bridge.stop();
    info.mockReset();
    sdkState.trackName = 'Test Track';
    mapSessionSpy.mockReset();
    mapSessionSpy.mockReturnValue({ drivers: [], DriverInfo: { Drivers: [] } });

    expect(passedId).toBeGreaterThan(0);
    const later = published.filter(({ track }) => track === 'Later Track');
    expect(later.map(({ id }) => id)).not.toContain(passedId);
  });

  it('stores the session it is in and picks a stored one up again', async () => {
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const first = await publishLmuSDKEvents(createOverlayManager());
    await vi.waitFor(() => expect(sessionRecordSpies.save).toHaveBeenCalled());
    const stored = sessionRecordSpies.save.mock.lastCall?.[0];
    first.stop();
    expect(sessionRecordSpies.close).toHaveBeenCalled();

    const updates = recorderUpdate.mock.calls.length;
    recorderReset.mockClear();
    worldTrackState.restart.mockClear();
    sessionRecordSpies.load.mockResolvedValueOnce(stored);
    const second = await publishLmuSDKEvents(createOverlayManager());
    await vi.waitFor(() =>
      expect(vi.mocked(logger.info)).toHaveBeenCalledWith(
        `[lmuSdkBridge] Same session as before; id=${stored.id}`
      )
    );
    await vi.waitFor(() =>
      expect(recorderUpdate.mock.calls.length).toBeGreaterThan(updates)
    );
    // Once for the track itself, and nothing restarted for the session.
    expect(recorderReset).toHaveBeenCalledTimes(1);
    expect(worldTrackState.restart).not.toHaveBeenCalled();
    second.stop();
  });

  it('keeps the world track checks through a clock step back the session id allows', async () => {
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() => expect(sessionPublishCount(overlayManager)).toBe(1));
    await new Promise((resolve) => setTimeout(resolve, 50));
    const restartsBefore = worldTrackState.restart.mock.calls.length;
    const updates = recorderUpdate.mock.calls.length;

    // 1.5 s back: more than the old 1 s check, within the id's 2 s.
    sdkState.currentET = 98.5;
    await vi.waitFor(() =>
      expect(recorderUpdate.mock.calls.length).toBeGreaterThan(updates + 2)
    );
    bridge.stop();
    sdkState.currentET = 100;

    expect(worldTrackState.restart.mock.calls.length).toBe(restartsBefore);
  });

  it('reads the session settings at the start and again for a new session on the same track', async () => {
    const reads = () =>
      restState.poller.burst.mock.calls.filter(([id]) => id === 'sessions')
        .length;
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() => expect(sessionPublishCount(overlayManager)).toBe(1));
    expect(reads()).toBe(1);

    sdkState.currentET = 0;

    await vi.waitFor(() => expect(reads()).toBe(2));
    bridge.stop();
  });

  describe('badges', () => {
    const teamsBursts = () =>
      restState.poller.burst.mock.calls
        .filter(([id]) => id === 'multiplayer-teams')
        .map(([, options]) => options as { isComplete: () => boolean });
    /** Whether the last burst would stop at an answer `ms` from now. */
    const stopsAfter = (ms: number) => {
      const at = performance.now() + ms;
      const clock = vi.spyOn(performance, 'now').mockReturnValue(at);
      try {
        return teamsBursts().at(-1)?.isComplete();
      } finally {
        clock.mockRestore();
      }
    };

    beforeEach(() => {
      sdkState.gameMode = 2;
      sdkState.drivers = [{ id: 1, name: 'Ada Lovelace', control: 2 }];
      // Every flag is held, so only the badges can keep a burst going.
      restState.data.session = {
        nationalities: { 'Ada Lovelace': 'GB', 'Alan Turing': 'GB' },
      };
    });

    afterEach(() => {
      sdkState.gameMode = 0;
      sdkState.drivers = [];
    });

    it('are asked for again in a new online session with the same drivers', async () => {
      const overlayManager = createOverlayManager();
      const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
      const bridge = await publishLmuSDKEvents(overlayManager);
      await vi.waitFor(() =>
        expect(sessionPublishCount(overlayManager)).toBe(1)
      );
      restState.poller.burst.mockClear();

      sdkState.session = 5;
      await vi.waitFor(() => expect(teamsBursts()).toHaveLength(1));
      bridge.stop();

      expect(stopsAfter(0)).toBe(false);
      expect(stopsAfter(20_000)).toBe(true);
    });

    it('are still asked for when a driver joins just after the change', async () => {
      const overlayManager = createOverlayManager();
      const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
      const bridge = await publishLmuSDKEvents(overlayManager);
      await vi.waitFor(() =>
        expect(sessionPublishCount(overlayManager)).toBe(1)
      );
      sdkState.session = 5;
      await vi.waitFor(() =>
        expect(sessionPublishCount(overlayManager)).toBe(2)
      );
      restState.poller.burst.mockClear();

      sdkState.drivers = [
        ...sdkState.drivers,
        { id: 2, name: 'Alan Turing', control: 2 },
      ];
      await vi.waitFor(() => expect(teamsBursts()).toHaveLength(1), {
        timeout: 5000,
      });
      bridge.stop();

      expect(stopsAfter(0)).toBe(false);
      expect(stopsAfter(20_000)).toBe(true);
    });

    it('are not asked for in a new offline session', async () => {
      sdkState.gameMode = 0;
      const overlayManager = createOverlayManager();
      const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
      const bridge = await publishLmuSDKEvents(overlayManager);
      await vi.waitFor(() =>
        expect(sessionPublishCount(overlayManager)).toBe(1)
      );
      sdkState.session = 5;
      await vi.waitFor(() =>
        expect(sessionPublishCount(overlayManager)).toBe(2)
      );
      bridge.stop();

      expect(teamsBursts()).toHaveLength(0);
    });
  });

  it('keeps private qualifying for the next session of an event, and forgets it for another event', async () => {
    const reads = () =>
      restState.poller.burst.mock.calls.filter(([id]) => id === 'sessions')
        .length;
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);
    await vi.waitFor(() => expect(reads()).toBe(1));
    const { session } = restState.data;
    session.privateQualifying = true;

    sdkState.session = 5;
    await vi.waitFor(() => expect(reads()).toBe(2));
    expect(session.privateQualifying).toBe(true);

    // LMU has not answered for any of these yet, so everyone shows.
    sdkState.serverName = 'Server B';
    await vi.waitFor(() => expect(reads()).toBe(3));
    expect(session.privateQualifying).toBeUndefined();

    session.privateQualifying = true;
    sdkState.currentET = 0;
    await vi.waitFor(() => expect(reads()).toBe(4));
    expect(session.privateQualifying).toBeUndefined();

    session.privateQualifying = true;
    sdkState.session = 1;
    await vi.waitFor(() => expect(reads()).toBe(5));
    expect(session.privateQualifying).toBeUndefined();

    session.privateQualifying = true;
    sdkState.trackName = 'Another Track';
    await vi.waitFor(() => expect(reads()).toBe(6));
    expect(session.privateQualifying).toBeUndefined();
    expect(restState.poller.burst).toHaveBeenCalledWith(
      'sessions',
      expect.objectContaining({ rereadBody: true })
    );
    bridge.stop();
  });

  it('restarts the track-map recording and world track checks when a new session starts on the same track', async () => {
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() => expect(sessionPublishCount(overlayManager)).toBe(1));
    const resetsBefore = recorderReset.mock.calls.length;
    const restartsBefore = worldTrackState.restart.mock.calls.length;

    sdkState.currentET = 0;

    await vi.waitFor(() =>
      expect(recorderReset.mock.calls.length).toBeGreaterThan(resetsBefore)
    );
    expect(recorderReset).toHaveBeenLastCalledWith(rawFrame().trackName);
    expect(worldTrackState.restart.mock.calls.length).toBeGreaterThan(
      restartsBefore
    );
    bridge.stop();
  });

  it('starts the poller when LMU comes up and stops it on teardown', async () => {
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() =>
      expect(restState.poller.setActive).toHaveBeenCalledWith(true)
    );

    bridge.stop();

    expect(restState.poller.stop).toHaveBeenCalled();
  });

  it('stops polling when the sim is confirmed gone', async () => {
    // Otherwise it keeps hitting a port nothing is serving any more.
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() =>
      expect(restState.poller.setActive).toHaveBeenCalledWith(true)
    );

    sdkState.readThrows = true;

    await vi.waitFor(() =>
      expect(restState.poller.setActive).toHaveBeenCalledWith(false)
    );
    bridge.stop();
  });
});

describe('publishLmuSDKEvents and learned sector boundaries', () => {
  const S2_START = 0.42;
  const S3_START = 0.77;
  const NOMINAL = [0, 1 / 3, 2 / 3];
  const LEARNED = [0, S2_START, S3_START];
  const WAIT = { timeout: 5000 };

  const approach = (sector: number, at: number) =>
    Array.from({ length: 15 }, (_, index) => ({
      sector: index < 14 ? sector - 1 : sector,
      pct: at - (14 - index) * 0.001,
    }));

  const lap = () => [...approach(1, S2_START), ...approach(2, S3_START)];

  const publishedSectorStarts = (overlayManager: OverlayManager) =>
    vi
      .mocked(overlayManager.publishMessage)
      .mock.calls.filter(([channel]) => channel === 'sessionData')
      .map(([, session]) =>
        (session as Session).SplitTimeInfo.Sectors.map(
          (sector) => sector.SectorStartPct
        )
      );

  const latestSectorStarts = (overlayManager: OverlayManager) =>
    publishedSectorStarts(overlayManager).at(-1);

  let bridge: IrSdkSourceBridge | undefined;

  const startBridge = async () => {
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    bridge = await publishLmuSDKEvents(overlayManager);
    return overlayManager;
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    sdkState.running = true;
    sdkState.readThrows = false;
    sdkState.currentET = 100;
    sdkState.drivers = [];
    sdkState.trackName = 'Test Track';
    sdkState.sectorFrames = [];
    restState.data.revision = 0;
    restState.data.session = {};
    const { mapLmuSession } = await vi.importActual<
      typeof import('../../lmu/mapSession')
    >('../../lmu/mapSession');
    mapSessionSpy.mockImplementation(
      (...args) =>
        mapLmuSession(
          ...(args as Parameters<typeof mapLmuSession>)
        ) as unknown as ReturnType<typeof mapSessionSpy>
    );
  });

  afterEach(() => {
    bridge?.stop();
    bridge = undefined;
    mapSessionSpy.mockReset();
    sdkState.currentET = 100;
    sdkState.trackName = 'Test Track';
    sdkState.sectorFrames = [];
  });

  it('keeps the nominal thirds after one lap and publishes the learned starts once a second lap agrees', async () => {
    sdkState.sectorFrames = lap();
    const overlayManager = await startBridge();

    await vi.waitFor(() => expect(sdkState.sectorFrames).toHaveLength(1), WAIT);
    await new Promise((resolve) => setTimeout(resolve, 600));
    const afterOneLap = publishedSectorStarts(overlayManager);
    expect(afterOneLap.length).toBeGreaterThan(0);
    expect(afterOneLap).toEqual(afterOneLap.map(() => NOMINAL));

    sdkState.sectorFrames.push(...lap());

    await vi.waitFor(
      () => expect(latestSectorStarts(overlayManager)).toEqual(LEARNED),
      WAIT
    );
  });

  it('keeps learned starts across a new session, drops them on another track and restores them on return', async () => {
    sdkState.sectorFrames = [...lap(), ...lap()];
    const overlayManager = await startBridge();

    await vi.waitFor(
      () => expect(latestSectorStarts(overlayManager)).toEqual(LEARNED),
      WAIT
    );

    const publishesBeforeNewSession =
      publishedSectorStarts(overlayManager).length;
    sdkState.currentET = 0;
    await vi.waitFor(
      () =>
        expect(publishedSectorStarts(overlayManager).length).toBeGreaterThan(
          publishesBeforeNewSession
        ),
      WAIT
    );
    expect(latestSectorStarts(overlayManager)).toEqual(LEARNED);

    sdkState.trackName = 'Other Track';
    await vi.waitFor(
      () => expect(latestSectorStarts(overlayManager)).toEqual(NOMINAL),
      WAIT
    );

    sdkState.trackName = 'Test Track';
    await vi.waitFor(
      () => expect(latestSectorStarts(overlayManager)).toEqual(LEARNED),
      WAIT
    );
  });
});

/**
 * The bridge's half of the driver-rating feature.
 *
 * Everything below the bridge -- the token exchange, the batching, the backoff
 * and the cache -- is covered by raceos/ and storage/driverRatings specs. What
 * only exists here is the join: which Steam ids leave the grid, that ranks are
 * read synchronously while a snapshot is built, and that an answer arriving
 * after that snapshot was published still reaches the renderer.
 */
describe('publishLmuSDKEvents and driver ratings', () => {
  const driver = (name: string) => ({ name, id: 1 });

  const namesRequested = () => ratingState.requested.flat();

  const sessionPublishCount = (overlayManager: OverlayManager) =>
    vi
      .mocked(overlayManager.publishMessage)
      .mock.calls.filter(([channel]) => channel === 'sessionData').length;

  beforeEach(() => {
    vi.clearAllMocks();
    sdkState.running = true;
    sdkState.readThrows = false;
    sdkState.drivers = [];
    ratingState.requested = [];
    ratingState.onResolved = undefined;
    ratingState.tapeClientBuilt = false;
  });

  it('asks about the driver names on the grid', async () => {
    sdkState.drivers = [driver('Herve Attard'), driver('Leonel Gomez')];
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() => expect(namesRequested().length).toBeGreaterThan(0));
    expect(new Set(namesRequested())).toEqual(
      new Set(['Herve Attard', 'Leonel Gomez'])
    );

    bridge.stop();
  });

  it('sends the name as the standings spell it', async () => {
    // Verbatim: same capitalisation, UTF-8 intact, and the '#1234'
    // discriminator kept -- it is part of the username, and the service
    // answers with it. Only surrounding padding is removed.
    sdkState.drivers = [driver('  Sébastien Rival#77 ')];
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() => expect(namesRequested().length).toBeGreaterThan(0));
    expect(namesRequested()).toContain('Sébastien Rival#77');

    bridge.stop();
  });

  it('leaves unnamed entries out of the lookup', async () => {
    // An empty slot is not a person. Asking about "" would fill a batch with
    // a name that cannot match and have the miss remembered against it.
    sdkState.drivers = [driver(''), driver('Herve Attard'), driver('   ')];
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() => expect(namesRequested().length).toBeGreaterThan(0));
    expect(namesRequested()).toEqual(['Herve Attard']);

    bridge.stop();
  });

  it('asks about the player even while their car is AI-controlled', async () => {
    // LMU holds your car under AI control until you take it, so in the garage
    // your own entry reads control 1. Skipping it meant your rank was the one
    // rank missing from the grid until you jumped in.
    sdkState.drivers = [
      { id: 0, name: 'Herve Attard', control: 1, isPlayer: true },
      { id: 1, name: 'Leonel Gomez', control: 2 },
    ];
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() => expect(namesRequested().length).toBeGreaterThan(0));
    expect(new Set(namesRequested())).toEqual(
      new Set(['Herve Attard', 'Leonel Gomez'])
    );

    bridge.stop();
  });

  it('asks about the player found by slot rather than by flag', async () => {
    // The second signal: playerVehicleIdx is 0 in this snapshot.
    sdkState.drivers = [{ id: 0, name: 'Herve Attard', control: 1 }];
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() => expect(namesRequested().length).toBeGreaterThan(0));
    expect(namesRequested()).toEqual(['Herve Attard']);

    bridge.stop();
  });

  it('leaves AI entries out of the lookup', async () => {
    // RaceOS is asked by name, the sim names its AI after real people, and
    // the service cannot tell the difference -- so an AI called "Herve
    // Attard" would be handed that person's rank and badge.
    sdkState.drivers = [
      { id: 3, name: 'Herve Attard', control: 2 },
      { id: 4, name: 'Leonel Gomez', control: 1 },
    ];
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() => expect(namesRequested().length).toBeGreaterThan(0));
    expect(namesRequested()).toEqual(['Herve Attard']);

    bridge.stop();
  });

  it('keeps an entry whose control the sim did not report', async () => {
    // `control === 1` only. A missing field must not quietly cost a human
    // their rank, which is the failure nobody would notice.
    sdkState.drivers = [{ id: 3, name: 'Herve Attard' }];
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() => expect(namesRequested().length).toBeGreaterThan(0));
    expect(namesRequested()).toEqual(['Herve Attard']);

    bridge.stop();
  });

  it('reports a slow session update without PERF_METRICS', async () => {
    // perfMetrics is opt-in: every mark returns early unless PERF_METRICS=1,
    // so on an ordinary run its spans measure nothing. Rebuilding and
    // broadcasting the snapshot is the one thing here that stalls the sim, and
    // finding that out should not need the app relaunched with a flag set.
    const slow = 25;
    mapSessionSpy.mockImplementation(() => {
      // Burns real time, since the warning is timed with performance.now().
      const until = performance.now() + slow;
      while (performance.now() < until) {
        /* spin */
      }
      return { drivers: [], DriverInfo: { Drivers: [] } };
    });

    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() =>
      expect(
        vi
          .mocked(logger.warn)
          .mock.calls.map(([m]) => String(m))
          .some((m) => m.includes('Slow session update'))
      ).toBe(true)
    );

    bridge.stop();
    mapSessionSpy.mockReset();
    mapSessionSpy.mockReturnValue({
      drivers: [],
      DriverInfo: { Drivers: [] },
    } as unknown as { drivers: []; DriverInfo: { Drivers: [] } });
  });

  it('says nothing when a session update is quick', async () => {
    // Which is every normal update. A line per rebuild at 2Hz would bury the
    // log it is meant to help read.
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() => expect(mapSessionSpy).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 60));

    expect(
      vi
        .mocked(logger.warn)
        .mock.calls.map(([m]) => String(m))
        .filter((m) => m.includes('Slow session update'))
    ).toEqual([]);

    bridge.stop();
  });

  it('reports what the published snapshot actually carries', async () => {
    // "Matched n/n" says the service answered and the answers were filed under
    // names the grid presents; it does not say they reached a driver. The
    // country arrives by a different route, so flags-and-no-ranks looks the
    // same from the renderer and from the lookup's own log. This line is what
    // distinguishes them, so it reads the snapshot about to be published.
    sdkState.drivers = [driver('Herve Attard'), driver('Leonel Gomez')];
    mapSessionSpy.mockReturnValueOnce({
      DriverInfo: {
        Drivers: [
          {
            LmuRating: {
              driverRank: 'Bronze',
              badge: 'sr-saint',
              countryCode: 'US',
            },
          },
          { LmuRating: { countryCode: 'AR' } },
        ],
      },
    } as unknown as { drivers: []; DriverInfo: { Drivers: [] } });

    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() =>
      expect(
        vi
          .mocked(logger.info)
          .mock.calls.map(([m]) => String(m))
          .some((m) => m.includes('Published ratings'))
      ).toBe(true)
    );
    const line = vi
      .mocked(logger.info)
      .mock.calls.map(([m]) => String(m))
      .find((m) => m.includes('Published ratings'));

    expect(line).toContain('1 ranked, 1 badged, 2 flagged of 2');

    bridge.stop();
  });

  it('hands the session mapper a synchronous rating lookup', async () => {
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() => expect(mapSessionSpy).toHaveBeenCalled());
    const ratingFor = mapSessionSpy.mock.calls[0][3] as (
      steamId: string
    ) => unknown;
    expect(typeof ratingFor).toBe('function');

    // It must read through the client rather than hold a snapshot of its own,
    // or a rank resolved later would never be picked up.
    ratingFor('Herve Attard');
    expect(ratingState.get).toHaveBeenCalledWith('Herve Attard');

    bridge.stop();
  });

  it('republishes the session when a rating resolves', async () => {
    // A rating lands long after the snapshot that asked for it. The signature
    // is pinned to a constant in this file's mocks, so a second sessionData
    // publish here can only come from the client's onResolved dropping it --
    // exactly the silent failure this guards: a rank sitting in the cache,
    // never reaching the renderer.
    sdkState.drivers = [driver('Herve Attard')];
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() => expect(sessionPublishCount(overlayManager)).toBe(1));

    ratingState.onResolved?.();

    await vi.waitFor(() =>
      expect(sessionPublishCount(overlayManager)).toBeGreaterThan(1)
    );
    bridge.stop();
  });

  it('drops the token and queue when the sim is confirmed gone', async () => {
    // The token was bought with a ticket that sim run minted, and nothing
    // queued can be asked about once the sim is not there to mint another.
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() =>
      expect(restState.poller.setActive).toHaveBeenCalledWith(true)
    );
    sdkState.readThrows = true;

    await vi.waitFor(() => expect(ratingState.reset).toHaveBeenCalled());
    bridge.stop();
  });

  it('flushes the rating cache on teardown', async () => {
    // Cache writes are debounced behind an unref'd timer, so without this a
    // rating resolved in the last second before a quit is simply lost.
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() => expect(ratingState.cache.load).toHaveBeenCalled());
    bridge.stop();

    expect(ratingState.cache.flush).toHaveBeenCalled();
  });
});

/**
 * Which rating source a replay gets.
 *
 * A replay cannot resolve ratings the live way: the ticket that authorises the
 * lookup is deliberately never recorded, so the live client would build a
 * cache, open an HTTPS agent, and ask the tape for a credential that is not
 * in it. The tape-backed client is the whole of what a replay needs, and
 * taking the other branch is what keeps a replay off the disk and off the
 * network entirely.
 */
describe('publishLmuSDKEvents rating source on a tape replay', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sdkState.running = true;
    sdkState.readThrows = false;
    sdkState.drivers = [];
    ratingState.requested = [];
    ratingState.tapeClientBuilt = false;
  });

  it('reads ratings from the tape instead of the service', async () => {
    vi.stubEnv('IRDASHIES_LMU_REPLAY', 'session.lmudt');
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() => expect(mapSessionSpy).toHaveBeenCalled());
    expect(ratingState.tapeClientBuilt).toBe(true);
    // No cache either: there is nothing worth persisting from a replay, and
    // loading one would let a live session's ratings into a tape's standings.
    expect(ratingState.cache.load).not.toHaveBeenCalled();

    // Nor the saved nationalities, for the same reason.
    expect(nationalityState.load).not.toHaveBeenCalled();
    expect(mapSessionSpy.mock.calls.at(-1)?.[6]).toBeUndefined();

    bridge.stop();
    expect(ratingState.cache.flush).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });

  it('uses the live client when not replaying', async () => {
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() => expect(ratingState.cache.load).toHaveBeenCalled());
    expect(ratingState.tapeClientBuilt).toBe(false);

    bridge.stop();
  });
});

/**
 * RaceOS switched off, which is how the app ships.
 *
 * A live session then stands on the local estimator instead: it is built, the
 * session's lookups route to it, and no transport, ticket fetcher or raceos
 * cache may exist -- no request can reach raceos.gg and no ticket is asked of
 * the sim. A tape replay builds nothing at all, and with the estimator
 * switched off too, a live session builds nothing either.
 */
describe('publishLmuSDKEvents with RaceOS disabled', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sdkState.running = true;
    sdkState.readThrows = false;
    sdkState.drivers = [{ name: 'Herve Attard', id: 1 }];
    ratingState.enabled = false;
    ratingState.liveClientBuilt = false;
    ratingState.tapeClientBuilt = false;
    ratingState.networkBuilt = false;
    ratingState.localEnabled = true;
    ratingState.localClientBuilt = false;
  });

  afterEach(() => {
    ratingState.enabled = true;
    ratingState.localEnabled = true;
    vi.unstubAllEnvs();
  });

  it('builds the local estimator as the rating source for a live session', async () => {
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() => expect(mapSessionSpy).toHaveBeenCalled());
    expect(ratingState.localClientBuilt).toBe(true);
    // Nothing of the disabled service, and nothing that could reach it.
    expect(ratingState.liveClientBuilt).toBe(false);
    expect(ratingState.tapeClientBuilt).toBe(false);
    expect(ratingState.networkBuilt).toBe(false);
    expect(ratingState.cache.load).not.toHaveBeenCalled();

    // The session's lookups route to the estimator, synchronously.
    const ratingFor = mapSessionSpy.mock.calls[0][3] as (
      name: string
    ) => unknown;
    ratingFor('Herve Attard');
    expect(ratingState.localGet).toHaveBeenCalledWith('Herve Attard');
    expect(ratingState.get).not.toHaveBeenCalled();

    bridge.stop();
    expect(ratingState.cache.flush).not.toHaveBeenCalled();
  });

  it('builds no rating source for a tape replay', async () => {
    vi.stubEnv('IRDASHIES_LMU_REPLAY', 'session.lmudt');
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() => expect(mapSessionSpy).toHaveBeenCalled());
    expect(ratingState.liveClientBuilt).toBe(false);
    expect(ratingState.tapeClientBuilt).toBe(false);
    expect(ratingState.networkBuilt).toBe(false);
    // A tape is a fixture: no live credential, and no estimates either, its
    // names being as old as the recording and often pseudonyms.
    expect(ratingState.localClientBuilt).toBe(false);
    expect(ratingState.cache.load).not.toHaveBeenCalled();

    const ratingFor = mapSessionSpy.mock.calls[0][3] as (
      name: string
    ) => unknown;
    expect(ratingFor('Herve Attard')).toBeUndefined();
    expect(ratingState.get).not.toHaveBeenCalled();
    expect(ratingState.localGet).not.toHaveBeenCalled();

    bridge.stop();
    expect(ratingState.cache.flush).not.toHaveBeenCalled();
  });

  it('builds nothing at all for a live session when the estimator is off too', async () => {
    ratingState.localEnabled = false;
    const overlayManager = createOverlayManager();
    const { publishLmuSDKEvents } = await import('./lmuSdkBridge');
    const bridge = await publishLmuSDKEvents(overlayManager);

    await vi.waitFor(() => expect(mapSessionSpy).toHaveBeenCalled());
    expect(ratingState.localClientBuilt).toBe(false);
    expect(ratingState.liveClientBuilt).toBe(false);
    expect(ratingState.tapeClientBuilt).toBe(false);
    expect(ratingState.networkBuilt).toBe(false);
    expect(ratingState.cache.load).not.toHaveBeenCalled();

    const ratingFor = mapSessionSpy.mock.calls[0][3] as (
      name: string
    ) => unknown;
    expect(ratingFor('Herve Attard')).toBeUndefined();
    expect(ratingState.localGet).not.toHaveBeenCalled();

    bridge.stop();
  });
});
