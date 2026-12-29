import {
  importedLapSlots,
  type ImportedLapSource,
} from '@irdashies/utils/lapTrace/importedLapSlots';
import { create, type StoreApi } from 'zustand';
import type {
  DetectedCorner,
  DetectedCorners,
  LapInvalidReason,
  LapTraceBridge,
  LapTraceRecord,
  LapTraceSampleSnapshot,
  LapTraceSource,
  SessionBestLapSnapshot,
  LapTraceView,
} from '@irdashies/types';
import {
  DETECTED_CORNERS_SCHEMA_VERSION,
  LAP_TRACE_SCHEMA_VERSION,
  MAX_LAP_SAMPLES,
} from '@irdashies/types';
import logger from '@irdashies/utils/logger';
import { leagueDriverName } from '../SessionStore/leagueView';
import {
  SampleBuffer,
  normalisePct,
  scaleDistances,
} from '@irdashies/shared/lapTrace/lapSamples';
import {
  type LapRecorderFrame,
  type LapRecorderOptions,
  type PendingLap,
  type RecorderLap,
  createLapRecorderStep,
  createRecorderLap,
  recordLapFrame,
} from '@irdashies/shared/lapTrace/lapRecorderCore';
import { MAX_METERS_BEHIND } from '@irdashies/utils/lapTrace/lapTraceWindow';
import { hydrateLapTrace } from '@irdashies/utils/lapTrace/hydrateLapTrace';
import {
  type PedalEventTracker,
  createPedalEventTracker,
  deriveEvents,
  pedalEventTrackerPush,
  resetPedalEventTracker,
} from '@irdashies/utils/lapTrace/pedalEvents';
import { parseGarage61Csv } from '@irdashies/utils/lapTrace/garage61CsvImport';
import {
  importFailureText,
  type LapTraceText,
} from '@irdashies/utils/lapTrace/lapTraceText';
import { ibtSamplesToLapTrace } from '@irdashies/utils/lapTrace/ibtLapImport';
import type {
  SamplePoint,
  SegmentSpan,
} from '@irdashies/domain/lapTrace/optimalLap';
import {
  OptimalLapTracker,
  crossingPoint,
} from '@irdashies/domain/lapTrace/optimalLapTracker';
import {
  NO_DETECTED_CORNERS,
  detectionLaps,
  isConfirmed,
  isLapJudged,
  judgeLap,
  rescaleCorners,
} from '@irdashies/domain/lapTrace/detectedCorners';

declare global {
  interface Window {
    lapTraceBridge?: LapTraceBridge;
  }
}

/**
 * Records the player's inputs sample by sample and holds the saved reference
 * lap the widget plots against.
 *
 * MEMORY CAP (R3.2): at most three laps are ever resident — the one being
 * driven, the reference and, with the session-best source, the next reference
 * waiting to be swapped in. The active lap's SampleBuffer grows by doubling up to
 * MAX_LAP_SAMPLES during the first lap on a track and is then reset in place
 * at every lap boundary, so a session of any length allocates no more than its
 * first lap did. The only per-lap allocation happens when a lap is promoted to
 * a new personal best, at which point its samples are copied out so the active
 * buffer can keep being reused.
 */

/** Keys of the Lap Trace texts, like every `referenceError`. */
export const SESSION_BEST_WAITING_KEY = 'reference.waitingForCleanLap';

export const SESSION_BEST_NEEDS_APP_KEY = 'reference.sessionBestDesktopOnly';

export const SESSION_BEST_NOTICE_MS = 4000;

export interface SessionBestNotice {
  driverName: string;
  lapTimeSec: number;
  serial: number;
}

/**
 * Shown in a renderer with no lap-trace bridge behind it — the OBS/browser
 * source. It can record and show a lap driven in that view, but the stored and
 * imported laps live on disk behind IPC that only the desktop app has.
 */
export const IMPORTED_LAP_NEEDS_APP_KEY = 'reference.importedDesktopOnly';

/**
 * How much of a finished lap is carried past the start/finish line for the
 * plot to draw behind the car. The widest window the settings allow, so the
 * carry-over is never the thing that runs out.
 */
const GHOST_CARRYOVER_M = MAX_METERS_BEHIND;

/**
 * Initial capacity of the carry-over buffer. GHOST_CARRYOVER_M of track at
 * 60 Hz is a few hundred samples at any racing speed; the buffer grows on its
 * own for the rare lap that ends crawling.
 */
const CARRY_OVER_CAPACITY = 1024;

export interface ActiveLap extends RecorderLap {
  /** Lap serials restart when a new recording session begins. */
  readonly sessionGeneration: number;
  carryOver: SampleBuffer;
  /** Pedal application points, kept in step with `samples`. */
  events: PedalEventTracker;
}

type PendingBest = PendingLap<LapTraceRecord>;

export interface LapTraceState {
  trackId: number | null;
  trackConfigName: string;
  carPath: string;
  trackLengthM: number;

  activeLap: ActiveLap | null;
  referenceLap: LapTraceView | null;
  /** Key of the Lap Trace text that says why there is no reference. */
  referenceError: string | null;
  demoReference: {
    lap: LapTraceView;
    previousTrackLengthM: number | null;
    previousReferenceError: string | null;
  } | null;
  /**
   * Which source the displayed reference came from. Promotion only swaps the
   * reference when this is 'best' — a driver comparing against an imported lap
   * must not have it silently replaced by their own.
   */
  referenceSource: LapTraceSource;
  /** Lap time of the stored personal best, used to decide promotion. */
  bestLapTimeSec: number;
  /**
   * Whether `bestLapTimeSec` reflects what is actually on disk.
   *
   * False from the moment a session is initialized until the stored best has
   * been read back. Promotion is blocked while it is false: the threshold
   * starts at infinity, so a lap completed in that window — or after a read
   * that failed — would beat it and overwrite a genuinely faster stored lap.
   * Declining to record a best is recoverable; destroying one is not.
   */
  bestLapLoaded: boolean;

  /**
   * A clean lap captured at the start/finish crossing, waiting for its official
   * LapLastLapTime to arrive (it lags the crossing by a few ticks). Promotion
   * is decided only once that time settles — so the best is timed to full
   * telemetry precision rather than the coarse sessionTime delta. Not rendered.
   */
  pendingBest: PendingBest | null;

  pendingReference: LapTraceView | null;
  sessionBestNotice: SessionBestNotice | null;

  /**
   * Corners detected from the driver's braking on this track and car, the
   * confirmed ones only. The same array until one is added or removed.
   */
  detectedCorners: readonly DetectedCorner[];
  /** Clean laps towards the first confirmed corner; see detectionLaps. */
  detectionLaps: number;
  /** Whether every segment of the optimal lap has a time. */
  optimalComplete: boolean;

  receiveSessionBest: (
    bridge: LapTraceBridge | undefined,
    best: SessionBestLapSnapshot['best'],
    announce: boolean,
    ownLap?: boolean
  ) => Promise<void>;

  /**
   * Bootstrap for a track/car combination. Allocates the active lap and loads
   * the stored best. Safe to call repeatedly; it no-ops when nothing that
   * matters has changed.
   */
  initialize: (
    bridge: LapTraceBridge | undefined,
    trackId: number,
    trackConfigName: string,
    carPath: string,
    trackLengthM: number
  ) => Promise<void>;

  /**
   * Record one telemetry frame. Called at telemetry rate — allocation-free
   * once the sample buffer has reached its working size.
   */
  collectPlayerFrame: (
    bridge: LapTraceBridge | undefined,
    sample: LapTraceSampleSnapshot
  ) => void;

  /** Load the reference lap for a source, or report why it is unavailable. */
  setReferenceFromSource: (
    bridge: LapTraceBridge | undefined,
    kind: LapTraceSource
  ) => Promise<void>;

  /**
   * Open the Garage 61 CSV file picker, parse the result, and store it under
   * the fixed sentinel key. If 'garage61' is already the active reference
   * source, updates referenceLap immediately so the widget reflects the new
   * import without waiting for the reference-source dropdown to be toggled
   * (the only other trigger for a re-fetch — see useLapTraceRecorder).
   */
  importGarage61Lap: (bridge: LapTraceBridge) => Promise<
    | {
        ok: true;
        label: string;
        lapTimeSec: number;
        driver?: string;
        car?: string;
        track?: string;
      }
    | { ok: false; error: LapTraceText }
    | { ok: 'cancelled' }
  >;

  /**
   * Open the .ibt file picker, parse the fastest valid lap in the main
   * process, and store it in the single imported-.ibt slot so it surfaces
   * whatever is being driven. Refreshes the visible reference immediately when
   * .ibt is the active source.
   */
  importIbtLap: (bridge: LapTraceBridge) => Promise<
    | {
        ok: true;
        label: string;
        lapTimeSec: number;
        fileName: string;
        driver?: string;
        car?: string;
        track?: string;
      }
    | { ok: false; error: LapTraceText }
    | { ok: 'cancelled' }
  >;

  /**
   * Throw away the stored lap for an import source and clear it from the
   * screen. Used when an import fails, so a stale lap is never left looking
   * like the file that just failed to load.
   */
  discardImportedLap: (
    bridge: LapTraceBridge,
    kind: ImportedLapSource
  ) => Promise<void>;

  /**
   * Delete the stored personal best for the track/car currently loaded and
   * reset the promotion threshold so the next clean lap becomes the new best.
   * Clears the on-screen reference too when 'best' is the active source. A
   * no-op when no track/car is loaded (nothing is being driven).
   */
  clearBestLap: (bridge: LapTraceBridge | undefined) => Promise<void>;

  /**
   * Cut laps into these segments for the optimal lap, from the track's
   * corners. An empty list stops building it.
   */
  setOptimalSegments: (spans: readonly SegmentSpan[]) => void;

  /**
   * Detect corners from the laps driven, for a track without corner data, or
   * null to stop. `minPeak` is the Minimum Brake Pressure setting.
   */
  setCornerDetection: (options: { minPeak: number } | null) => void;

  /**
   * Re-read the stored corners before this window starts saving them. They
   * replace the ones detected here; those are saved when nothing is stored.
   */
  reloadDetectedCorners: (bridge: LapTraceBridge | undefined) => Promise<void>;

  /**
   * Abandon a corner re-read still in flight when this window stops saving
   * them, so its result can no longer write. The corners known here stay.
   */
  cancelDetectedCornersReload: () => void;

  /**
   * Delete the optimal lap for the track/car currently loaded and start it
   * again from the next laps driven. Clears the on-screen reference too when
   * 'optimal' is the active source.
   */
  clearOptimalLap: (bridge: LapTraceBridge | undefined) => Promise<void>;

  /**
   * Re-read the stored best before this window starts saving laps, keeping
   * the faster of the stored lap and the one known here. Promotion is blocked
   * until the read completes.
   */
  reloadBestLapTime: (bridge: LapTraceBridge | undefined) => Promise<void>;

  /**
   * Abandon a re-read still in flight when this window stops saving laps, so
   * its result can no longer write. A lap held during the read is kept in
   * memory only.
   */
  cancelBestLapReload: () => void;

  /**
   * Re-read the stored optimal lap before this window starts saving laps,
   * keeping any segment built here that beats it.
   */
  reloadOptimalLap: (bridge: LapTraceBridge | undefined) => Promise<void>;

  /**
   * Abandon an optimal-lap re-read still in flight when this window stops
   * saving laps, and let it report again without saving.
   */
  cancelOptimalReload: () => void;

  showDemoReference: (record: LapTraceRecord) => void;
  hideDemoReference: () => void;

  reset: () => void;
}

function createActiveLap(sessionGeneration: number): ActiveLap {
  return {
    ...createRecorderLap(null),
    sessionGeneration,
    // Only ever holds GHOST_CARRYOVER_M of track, so it starts far smaller
    // than a lap buffer and grows only if a lap ends at a crawl.
    carryOver: new SampleBuffer(CARRY_OVER_CAPACITY),
    events: createPedalEventTracker(),
  };
}

/** Copy the active lap's samples out so its buffer can keep being reused. */
function snapshotActiveLap(
  lap: ActiveLap,
  state: LapTraceState,
  lapTimeSec: number
): LapTraceRecord {
  return {
    schemaVersion: LAP_TRACE_SCHEMA_VERSION,
    source: {
      kind: 'best',
      label: 'Personal Best',
      importedAt: Date.now(),
    },
    trackId: state.trackId ?? -1,
    trackConfigName: state.trackConfigName,
    carPath: state.carPath,
    trackLengthM: state.trackLengthM,
    lapTimeSec,
    samples: lap.samples.toRecordSamples(),
    recordedAt: Date.now(),
  };
}

/**
 * Bring a stored record onto the current session.
 *
 * WeekendInfo.TrackLength is only 2dp on some tracks, so a lap saved in one
 * session can carry a slightly different length from another; its distances
 * are rescaled so the reference lines up with the car. A different track
 * *config* is a different circuit though, and replaying it would be actively
 * misleading — so that case is rejected. So is any record from another schema
 * version: the format is unreleased and nothing migrates it.
 */
function adaptStoredRecord(
  record: LapTraceRecord,
  state: LapTraceState
): (LapTraceRecord & Pick<LapTraceView, 'storedTrackLengthM'>) | null {
  if (record.schemaVersion !== LAP_TRACE_SCHEMA_VERSION) {
    logger.info(
      `[LapTrace] Ignoring saved lap from schema ${record.schemaVersion}`
    );
    return null;
  }
  if (!record.samples || record.samples.length < 2) return null;
  if (
    record.trackConfigName &&
    state.trackConfigName &&
    record.trackConfigName !== state.trackConfigName
  ) {
    logger.info(
      `[LapTrace] Ignoring saved lap for a different track config (${record.trackConfigName})`
    );
    return null;
  }
  if (
    state.trackLengthM > 0 &&
    record.trackLengthM > 0 &&
    record.trackLengthM !== state.trackLengthM
  ) {
    logger.info(
      `[LapTrace] Rescaling saved lap from ${record.trackLengthM} m to ${state.trackLengthM} m`
    );
    return {
      ...record,
      trackLengthM: state.trackLengthM,
      storedTrackLengthM: record.trackLengthM,
      samples: scaleDistances(
        record.samples,
        state.trackLengthM / record.trackLengthM
      ),
    };
  }
  return record;
}

/**
 * Builds the optimal lap from the laps being driven, segment by segment. One
 * per window, like the recorder it follows; it holds a single lap's worth of
 * samples, split across the segments.
 */
const optimal = new OptimalLapTracker();

/** The optimal lap as a stored record, or null until every segment has a time. */
function optimalRecord(state: LapTraceState): LapTraceRecord | null {
  const samples = optimal.stitched();
  if (!samples || state.trackId === null) return null;
  const now = Date.now();
  return {
    schemaVersion: LAP_TRACE_SCHEMA_VERSION,
    source: { kind: 'optimal', label: 'Optimal Lap', importedAt: now },
    trackId: state.trackId,
    trackConfigName: state.trackConfigName,
    carPath: state.carPath,
    trackLengthM: state.trackLengthM,
    lapTimeSec: optimal.lapTimeSec,
    samples,
    recordedAt: now,
  };
}

function saveOptimalRecord(
  bridge: LapTraceBridge | undefined,
  record: LapTraceRecord
): void {
  if (!bridge) return;
  if (record.samples.length > MAX_LAP_SAMPLES) {
    logger.warn(
      `[LapTrace] Optimal lap not saved: ${record.samples.length} samples is over the ${MAX_LAP_SAMPLES} limit`
    );
    return;
  }
  bridge
    .saveLapTrace(record.trackId, record.carPath, 'optimal', record)
    .catch((e: Error) =>
      logger.error('[LapTrace] Failed to save optimal lap', e)
    );
}

/** Set while the track has no corner data of its own. */
let cornerDetection: { minPeak: number } | null = null;
/**
 * The corners known on this track and car, the ones still being confirmed
 * included. The store shows them once the lap line's work is done, so the
 * optimal lap is not cut differently before the finished lap is merged in.
 */
let knownCorners: DetectedCorners = NO_DETECTED_CORNERS;
let cornersToShow = false;
/** False until the stored corners have been read; no lap is judged meanwhile. */
let cornersLoaded = false;
/** False when that read failed: what is stored must not be overwritten. */
let cornersSavable = false;
/** The newest re-read of the stored corners; an older one is dropped. */
let cornersReloadGeneration = 0;
let reloadingCorners = false;
/** What `cornersLoaded` goes back to when that re-read is abandoned. */
let cornersLoadedBeforeReload = false;
/**
 * The fastest clean lap since the session began. Laps are judged against it
 * while no best is known: reading it failed or is not done, or it was cleared.
 */
let fastestCleanLapSec = Number.POSITIVE_INFINITY;

const showKnownCorners = (
  set: StoreApi<LapTraceState>['setState'],
  get: StoreApi<LapTraceState>['getState']
) => {
  cornersToShow = false;
  const shown = get().detectedCorners;
  const confirmed = knownCorners.corners.filter(isConfirmed);
  const unchanged =
    shown.length === confirmed.length &&
    shown.every(
      (corner, i) =>
        corner.brakeM === confirmed[i].brakeM &&
        corner.slowestM === confirmed[i].slowestM
    );
  set({
    detectedCorners: unchanged ? shown : confirmed,
    detectionLaps: detectionLaps(knownCorners),
  });
};

function saveKnownCorners(
  bridge: LapTraceBridge | undefined,
  { trackId, trackConfigName, carPath, trackLengthM }: LapTraceState
) {
  if (!cornersSavable || trackId === null) return;
  bridge
    ?.saveDetectedCorners?.(trackId, carPath, {
      schemaVersion: DETECTED_CORNERS_SCHEMA_VERSION,
      trackConfigName,
      trackLengthM,
      ...knownCorners,
    })
    .catch((e: Error) =>
      logger.error('[LapTrace] Failed to save detected corners', e)
    );
}

async function readStoredCorners(
  bridge: LapTraceBridge,
  { trackId, trackConfigName, carPath, trackLengthM }: LapTraceState
): Promise<DetectedCorners | null> {
  if (trackId === null) return null;
  const stored = await bridge.getDetectedCorners?.(trackId, carPath);
  if (!stored) return null;
  if (
    stored.trackConfigName &&
    trackConfigName &&
    stored.trackConfigName !== trackConfigName
  ) {
    logger.info(
      `[LapTrace] Ignoring corners detected on another track config (${stored.trackConfigName})`
    );
    return null;
  }
  return rescaleCorners(
    { corners: stored.corners, laps: stored.laps },
    trackLengthM / stored.trackLengthM
  );
}

type LapFinishingListener = (
  crossing: Readonly<SamplePoint>,
  frame: Readonly<LapRecorderFrame>
) => void;
const lapFinishingListeners = new Set<LapFinishingListener>();

/** Synchronous so the finishing lap's samples, pedal events and reference are still current. */
export function subscribeLapFinishing(listener: LapFinishingListener) {
  lapFinishingListeners.add(listener);
  return () => lapFinishingListeners.delete(listener);
}

const recorderOptions: LapRecorderOptions<LapTraceRecord, ActiveLap> = {
  carryOverM: GHOST_CARRYOVER_M,
  capture: (lap) => snapshotActiveLap(lap, useLapTraceStore.getState(), -1),
  onLapReset: (lap) => resetPedalEventTracker(lap.events),
  onSampleStored: (lap, distanceM, throttle, brake) =>
    pedalEventTrackerPush(lap.events, distanceM, throttle, brake),
  onLapFinishing: (lap, frame) => {
    const crossing = crossingPoint(
      frame,
      lap,
      useLapTraceStore.getState().trackLengthM
    );
    optimal.finishLap(lap, crossing, frame.sessionTime);
    for (const listener of lapFinishingListeners) {
      try {
        listener(crossing, frame);
      } catch (error) {
        // A panel failure must not interrupt the recorder before it resets.
        logger.error('[LapTrace] Lap finish listener failed', error);
      }
    }
  },
};

const step = createLapRecorderStep<LapTraceRecord>();

async function loadSessionBest(
  bridge: LapTraceBridge,
  state: () => LapTraceState
): Promise<LapTraceView | null> {
  const record = await bridge.getSessionBestLap();
  if (!record) return null;
  const current = state();
  if (current.trackId !== null && record.trackId !== current.trackId) {
    return null;
  }
  const adapted = adaptStoredRecord(record, current);
  return adapted ? hydrateLapTrace(adapted) : null;
}

/*
 * Both `initialize` and `setReferenceFromSource` read from disk across an
 * await, and either can be called again (a track change, a flick through the
 * reference dropdown) while the previous read is still in flight. Reads can
 * resolve out of order, so each tags itself with the generation current when it
 * started and drops its result if a newer call has since superseded it —
 * otherwise the older session's best time, or the previously selected source,
 * lands on top of the newer one. The counters are deliberately outside the
 * store: they gate writes and nothing renders from them.
 */
let sessionGeneration = 0;
let referenceGeneration = 0;
let optimalGeneration = 0;
let optimalReferenceGeneration = 0;
let optimalReloadGeneration = 0;
let bestReadGeneration = -1;
const invalidateBestRead = () => {
  if (bestReadGeneration === referenceGeneration) referenceGeneration++;
};
let promotedBest: LapTraceRecord | null = null;
let reloadingBest = false;
let reloadGeneration = 0;
let loadedBeforeReload = false;
let heldBest: LapTraceRecord | null = null;
const takeHeldBest = () => {
  const held = heldBest;
  heldBest = null;
  return held;
};
let noticeSerial = 0;
let playerOnTrack = false;
let playerSessionTime = Number.NEGATIVE_INFINITY;
const SESSION_BEST_SWAP_WINDOW_SEC = 1;
let sessionLoadInFlight = false;
let queuedSessionBest: Parameters<LapTraceState['receiveSessionBest']> | null =
  null;
const takeQueuedSessionBest = () => {
  const queued = queuedSessionBest;
  queuedSessionBest = null;
  return queued;
};

/**
 * Lap-line work that can wait for the frames after the line: building the
 * optimal lap and showing a new reference. One task runs per idle period,
 * so each lands in a frame of its own instead of all in the one where the
 * lap ends. Tasks run in the order queued. A new best is saved at the line
 * itself, so a quit or a clear right after it cannot lose or revive it.
 */
const IDLE_TIMEOUT_MS = 500;
const idleTasks: (() => void)[] = [];
let idleScheduled = false;

const runIdleTask = () => {
  idleScheduled = false;
  const task = idleTasks.shift();
  try {
    task?.();
  } finally {
    if (idleTasks.length > 0) scheduleIdleTask();
  }
};

function scheduleIdleTask() {
  if (idleScheduled) return;
  idleScheduled = true;
  if (typeof requestIdleCallback === 'function') {
    requestIdleCallback(runIdleTask, { timeout: IDLE_TIMEOUT_MS });
  } else {
    setTimeout(runIdleTask, 0);
  }
}

const later = (task: () => void) => {
  idleTasks.push(task);
  scheduleIdleTask();
};

/**
 * Runs every queued lap-line task now: before a session change, a reset, or
 * the page going away (a refresh or the window closing), so an optimal lap
 * built from this session is saved against it.
 */
export const runPendingLapTraceWork = () => {
  while (idleTasks.length > 0) idleTasks.shift()?.();
};

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', runPendingLapTraceWork);
}

/** Newest optimal lap queued for building; older queued builds give way. */
let optimalTaskToken = 0;
/**
 * Moves when this window stops saving laps (another Lap Trace took over), so
 * a build queued while it still did does not overwrite the new owner's lap.
 */
let optimalWriteGeneration = 0;

/**
 * Judge a finished clean lap for corners, in an idle frame. The result is saved
 * there, so a quit loses nothing, and shown from collectPlayerFrame.
 */
function detectCornersLater(
  get: StoreApi<LapTraceState>['getState'],
  bridge: LapTraceBridge | undefined,
  { samples, trackLengthM }: LapTraceRecord,
  { minPeak }: { minPeak: number },
  mayRemove: boolean
) {
  const generation = sessionGeneration;
  const writeAt = optimalWriteGeneration;
  later(() => {
    if (generation !== sessionGeneration || !cornersLoaded) return;
    knownCorners = judgeLap(
      knownCorners,
      { samples, events: deriveEvents(samples), trackLengthM },
      minPeak,
      mayRemove
    );
    cornersToShow = true;
    if (writeAt === optimalWriteGeneration) saveKnownCorners(bridge, get());
  });
}

function saveBestRecord(
  bridge: LapTraceBridge | undefined,
  record: LapTraceRecord
) {
  if (!bridge) return;
  bridge
    .saveLapTrace(record.trackId, record.carPath, 'best', record)
    .catch((e: Error) => logger.error('[LapTrace] Failed to save best lap', e));
}

/**
 * A new best at the line. Its time counts at once, so the next lap is
 * measured against it, and it is sent to be saved at once (about 1 ms);
 * showing it follows in an idle frame.
 */
function promoteBestAtLine(
  set: StoreApi<LapTraceState>['setState'],
  get: StoreApi<LapTraceState>['getState'],
  bridge: LapTraceBridge | undefined,
  record: LapTraceRecord,
  extra: Partial<LapTraceState>
) {
  const isShowingBest = get().referenceSource === 'best';
  if (isShowingBest) invalidateBestRead();
  promotedBest = record;
  set({ ...extra, bestLapTimeSec: record.lapTimeSec });
  if (isShowingBest) {
    const generation = sessionGeneration;
    const shownAt = referenceGeneration;
    later(() => {
      if (
        generation !== sessionGeneration ||
        shownAt !== referenceGeneration ||
        promotedBest !== record ||
        // A reload may have found a faster lap stored meanwhile.
        get().bestLapTimeSec !== record.lapTimeSec ||
        get().referenceSource !== 'best'
      ) {
        return;
      }
      set({ referenceLap: hydrateLapTrace(record), referenceError: null });
    });
  }
  saveBestRecord(bridge, record);
}

function promoteBest(
  set: StoreApi<LapTraceState>['setState'],
  get: StoreApi<LapTraceState>['getState'],
  bridge: LapTraceBridge | undefined,
  record: LapTraceRecord,
  extra: Partial<LapTraceState> = {}
) {
  const isShowingBest = get().referenceSource === 'best';
  if (isShowingBest) invalidateBestRead();
  promotedBest = record;
  set({
    ...extra,
    bestLapTimeSec: record.lapTimeSec,
    ...(isShowingBest
      ? { referenceLap: hydrateLapTrace(record), referenceError: null }
      : {}),
  });
  saveBestRecord(bridge, record);
}

function createLapImportActions(
  set: StoreApi<LapTraceState>['setState'],
  get: StoreApi<LapTraceState>['getState']
): Pick<LapTraceState, 'importGarage61Lap' | 'importIbtLap'> {
  const saveImportedLap = async (
    bridge: LapTraceBridge,
    kind: ImportedLapSource,
    record: LapTraceRecord
  ) => {
    try {
      await bridge.saveLapTrace(record.trackId, record.carPath, kind, record);
    } catch (error) {
      logger.error(`[LapTrace] Failed to save imported ${kind} lap`, error);
      await get().discardImportedLap(bridge, kind);
      return {
        ok: false as const,
        error: { key: 'reference.saveFailed' },
      };
    }
    const state = get();
    if (state.referenceSource === kind) {
      const adapted = adaptStoredRecord(record, state) ?? record;
      referenceGeneration++;
      set({ referenceLap: hydrateLapTrace(adapted), referenceError: null });
    }
    bridge.notifyReferenceUpdated?.();
    const { label, driver, car, track } = record.source;
    return {
      ok: true as const,
      label,
      lapTimeSec: record.lapTimeSec,
      driver,
      car,
      track,
    };
  };

  return {
    importGarage61Lap: async (bridge) => {
      const fail = async (error: LapTraceText) => {
        await get().discardImportedLap(bridge, 'garage61');
        return { ok: false as const, error };
      };

      let picked;
      try {
        picked = await bridge.pickGarage61Csv();
      } catch (e) {
        logger.warn('[LapTrace] Garage 61 file picker failed', e);
        return fail({ key: 'reference.filePickerFailed' });
      }
      if (!picked) return { ok: 'cancelled' };
      if ('error' in picked) return fail(importFailureText(picked));

      const result = parseGarage61Csv(picked.csvText, picked.fileName);
      if (!result.ok) {
        logger.warn(
          `[LapTrace] Garage 61 CSV parse failed: ${result.error.key}`,
          result.error.values
        );
        return fail(result.error);
      }

      return saveImportedLap(bridge, 'garage61', result.record);
    },

    importIbtLap: async (bridge) => {
      const fail = async (error: LapTraceText) => {
        await get().discardImportedLap(bridge, 'manual');
        return { ok: false as const, error };
      };

      let result;
      try {
        result = await bridge.pickAndParseIbtLap();
      } catch (e) {
        logger.warn('[LapTrace] .ibt import failed', e);
        return fail({ key: 'reference.ibtImportFailed' });
      }
      if (!result) return { ok: 'cancelled' };
      if ('error' in result) return fail(importFailureText(result));

      let lap;
      try {
        lap = ibtSamplesToLapTrace(result);
      } catch (e) {
        logger.warn('[LapTrace] Failed to build lap from .ibt samples', e);
        return fail({ key: 'reference.ibtProcessFailed' });
      }
      if (!lap.ok) {
        logger.warn(`[LapTrace] Unusable .ibt lap: ${lap.error.key}`);
        return fail(lap.error);
      }

      const saved = await saveImportedLap(bridge, 'manual', lap.record);
      return saved.ok ? { ...saved, fileName: result.fileName } : saved;
    },
  };
}

export const useLapTraceStore = create<LapTraceState>((set, get) => ({
  trackId: null,
  trackConfigName: '',
  carPath: '',
  trackLengthM: 0,

  activeLap: null,
  referenceLap: null,
  referenceError: null,
  demoReference: null,
  referenceSource: 'best',
  bestLapTimeSec: Number.POSITIVE_INFINITY,
  bestLapLoaded: false,
  pendingBest: null,
  pendingReference: null,
  sessionBestNotice: null,
  detectedCorners: NO_DETECTED_CORNERS.corners,
  detectionLaps: 0,
  optimalComplete: false,

  initialize: async (
    bridge,
    trackId,
    trackConfigName,
    carPath,
    trackLengthM
  ) => {
    if (!(trackLengthM > 0) || !carPath || trackId <= 0) return;

    // Finish the last session's lap-line work against that session first.
    runPendingLapTraceWork();

    // This call now owns the session; anything still in flight is stale. The
    // reference generation moves too — the cleared referenceLap below belongs
    // to this session, and a pending source read for the old one must not
    // repaint it.
    const generation = ++sessionGeneration;
    promotedBest = null;
    reloadingBest = false;
    reloadingCorners = false;
    heldBest = null;
    fastestCleanLapSec = Number.POSITIVE_INFINITY;
    referenceGeneration++;

    // The segments come from the track's corners and length, supplied by the
    // recorder hook whenever those change. A new session on the same layout
    // keeps them, since nothing will supply them again; another layout must
    // not be cut with the old one's.
    const before = get();
    if (
      before.trackId !== trackId ||
      before.trackConfigName !== trackConfigName ||
      before.trackLengthM !== trackLengthM
    ) {
      optimal.setSegments([], trackLengthM);
    }
    optimal.clear();

    // A new session on the same track with the same car keeps its corners.
    const sameCorners =
      cornersLoaded &&
      before.trackId === trackId &&
      before.trackConfigName === trackConfigName &&
      before.carPath === carPath &&
      before.trackLengthM === trackLengthM;
    if (!sameCorners) {
      knownCorners = NO_DETECTED_CORNERS;
      cornersLoaded = false;
      cornersSavable = false;
    }
    showKnownCorners(set, get);

    set({
      optimalComplete: false,
      trackId,
      trackConfigName,
      carPath,
      trackLengthM,
      activeLap: createActiveLap(generation),
      referenceLap: null,
      referenceError: null,
      bestLapTimeSec: Number.POSITIVE_INFINITY,
      bestLapLoaded: false,
      pendingBest: null,
      pendingReference: null,
      sessionBestNotice: null,
    });

    // Seed the promotion threshold from the stored best, independently of
    // whichever source the user has chosen to display. Nothing may be promoted
    // until this resolves, or the first lap of the session would overwrite a
    // faster stored one simply by finishing before the read did.
    if (!bridge) {
      // No persistence at all, so there is no stored lap to protect.
      cornersLoaded = true;
      set({ bestLapLoaded: true });
      return;
    }

    if (!sameCorners) {
      void readStoredCorners(bridge, get())
        .then((stored) => {
          // Loaded already: a re-read begun later has finished, and laps may
          // have been judged since.
          if (generation !== sessionGeneration || cornersLoaded) return;
          knownCorners = stored ?? NO_DETECTED_CORNERS;
          cornersSavable = true;
        })
        .catch((e: unknown) => {
          logger.warn('[LapTrace] Failed to load detected corners', e);
        })
        .finally(() => {
          if (generation !== sessionGeneration || cornersLoaded) return;
          // A re-read still in flight replaces the list, so no lap is judged
          // until it is done or abandoned.
          if (reloadingCorners) cornersLoadedBeforeReload = true;
          else cornersLoaded = true;
          showKnownCorners(set, get);
        });
    } else if (!cornersSavable) {
      // The last read failed: try again, so this session can save them.
      void get().reloadDetectedCorners(bridge);
    }

    // The optimal lap carries on from the one stored for this track and car,
    // and is not reported or saved until that has been read. A read that
    // fails leaves it held, like the best lap below.
    optimal.begin();
    const optimalRead = optimalGeneration;
    const optimalReload = ++optimalReloadGeneration;
    void bridge
      .getLapTrace(trackId, carPath, 'optimal', { strict: true })
      .then((stored) => {
        if (generation !== sessionGeneration) return;
        if (optimalRead !== optimalGeneration) return;
        if (optimalReload !== optimalReloadGeneration) return;
        const adapted = stored ? adaptStoredRecord(stored, get()) : null;
        optimal.seed(adapted && adapted.lapTimeSec > 0 ? adapted : null);
        set({ optimalComplete: optimal.isComplete });
      })
      .catch((e: unknown) => {
        if (generation !== sessionGeneration) return;
        logger.warn('[LapTrace] Failed to load stored optimal lap', e);
      });

    try {
      const stored = await bridge.getLapTrace(trackId, carPath, 'best', {
        strict: true,
      });
      if (generation !== sessionGeneration) return;
      const adapted = stored ? adaptStoredRecord(stored, get()) : null;
      set({
        bestLapLoaded: true,
        ...(adapted && adapted.lapTimeSec > 0
          ? { bestLapTimeSec: adapted.lapTimeSec }
          : {}),
      });
    } catch (e) {
      // Left unloaded on purpose: a best that could not be read is not a best
      // that can be beaten.
      if (generation !== sessionGeneration) return;
      logger.warn('[LapTrace] Failed to load stored best lap', e);
    }
  },

  collectPlayerFrame: (bridge, sample) => {
    playerOnTrack = sample.isOnTrack;
    playerSessionTime = sample.sessionTime;
    const state = get();
    const lap = state.activeLap;
    if (!lap || !(state.trackLengthM > 0)) return;

    const lapSerialBefore = lap.lapSerial;
    recordLapFrame(
      lap,
      state.pendingBest,
      sample,
      state.trackLengthM,
      recorderOptions,
      step
    );

    if (step.positionJumped) {
      logger.info(
        `[LapTrace] Position jump to ${(normalisePct(sample.lapDistPct) * 100).toFixed(1)}% — restarting the lap in progress`
      );
    }

    const finalised = step.finalised;
    const lastLapTime = step.finalisedLapTimeSec;
    if (
      finalised &&
      state.bestLapLoaded &&
      lastLapTime < state.bestLapTimeSec
    ) {
      const record = finalised.payload;
      record.lapTimeSec = lastLapTime;
      // The new best is saved, but only becomes the displayed reference
      // when the driver is comparing against their best — swapping it in
      // under an imported Garage 61 lap would replace their chosen target
      // silently.
      promoteBestAtLine(set, get, bridge, record, {
        pendingBest: step.pending,
      });
      logger.info(
        `[LapTrace] New best lap recorded (${lastLapTime.toFixed(3)}s, lap ${sample.lapCompleted})`
      );
    } else if (
      finalised &&
      reloadingBest &&
      lastLapTime > 0 &&
      lastLapTime < (heldBest?.lapTimeSec ?? Number.POSITIVE_INFINITY)
    ) {
      const record = finalised.payload;
      record.lapTimeSec = lastLapTime;
      heldBest = record;
      set({ pendingBest: step.pending });
    } else if (step.pending !== state.pendingBest) {
      set({ pendingBest: step.pending });
    }

    if (step.notify) set({ activeLap: lap });

    // Measured against the best lap before this one.
    if (finalised) {
      // Without a known best (not read, cleared or none stored) the fastest
      // lap of the session stands in. That may be a slow one itself, or there
      // is none and any lap passes, so such a lap must not remove corners.
      const mayRemove =
        state.bestLapLoaded && Number.isFinite(state.bestLapTimeSec);
      const bestSec = mayRemove
        ? state.bestLapTimeSec
        : Math.min(state.bestLapTimeSec, fastestCleanLapSec);
      if (cornerDetection && isLapJudged(lastLapTime, bestSec)) {
        detectCornersLater(
          get,
          bridge,
          finalised.payload,
          cornerDetection,
          mayRemove
        );
      }
      if (lastLapTime > 0 && lastLapTime < fastestCleanLapSec) {
        fastestCleanLapSec = lastLapTime;
      }
    }

    if (sample.sessionTime >= 0 && optimal.observe(lap, sample.sessionTime)) {
      if (!get().optimalComplete) set({ optimalComplete: true });
      // Stitching the optimal lap together takes several milliseconds, and
      // the tracker keeps what it stitches from, so it waits for an idle
      // frame and is saved there; showing it takes another. A clear or a new
      // session before then drops or runs the queued build.
      const generation = sessionGeneration;
      const token = ++optimalTaskToken;
      const writeAt = optimalWriteGeneration;
      const current = () =>
        generation === sessionGeneration && token === optimalTaskToken;
      later(() => {
        if (!current()) return;
        const record = optimalRecord(get());
        if (!record) return;
        optimalReferenceGeneration++;
        const shownAt = optimalReferenceGeneration;
        logger.info(
          `[LapTrace] Optimal lap improved (${record.lapTimeSec.toFixed(3)}s)`
        );
        if (get().referenceSource === 'optimal') {
          later(() => {
            if (
              !current() ||
              shownAt !== optimalReferenceGeneration ||
              get().referenceSource !== 'optimal'
            ) {
              return;
            }
            set({
              referenceLap: hydrateLapTrace(record),
              referenceError: null,
            });
          });
        }
        if (writeAt === optimalWriteGeneration) {
          saveOptimalRecord(bridge, record);
        }
      });
    }

    if (
      cornersToShow &&
      idleTasks.length === 0 &&
      !optimal.hasUnmergedLaps(lap.lapSerial)
    ) {
      showKnownCorners(set, get);
    }

    const pendingReference = state.pendingReference;
    if (
      pendingReference &&
      ((lap.lapSerial !== lapSerialBefore && !step.positionJumped) ||
        !sample.isOnTrack)
    ) {
      set({
        referenceLap: pendingReference,
        referenceError: null,
        pendingReference: null,
      });
    }
  },

  receiveSessionBest: async (bridge, best, announce, ownLap = false) => {
    if (get().referenceSource !== 'session') {
      if (sessionLoadInFlight) {
        queuedSessionBest = [bridge, best, announce, ownLap];
      }
      return;
    }
    if (!best) {
      referenceGeneration++;
      set({
        referenceLap: null,
        pendingReference: null,
        referenceError: SESSION_BEST_WAITING_KEY,
      });
      return;
    }
    if (!bridge) return;

    const generation = ++referenceGeneration;
    let lap: LapTraceView | null;
    try {
      lap = await loadSessionBest(bridge, get);
    } catch (e) {
      logger.warn('[LapTrace] Failed to load the session best', e);
      return;
    }
    if (!lap || generation !== referenceGeneration) return;

    const state = get();
    const shown = state.pendingReference ?? state.referenceLap;
    if (
      shown?.source.kind === 'session' &&
      shown.lapTimeSec === lap.lapTimeSec &&
      shown.source.driver === lap.source.driver
    ) {
      return;
    }

    if (announce) {
      const serial = ++noticeSerial;
      set({
        sessionBestNotice: {
          driverName: leagueDriverName(best.driverName),
          lapTimeSec: best.lapTimeSec,
          serial,
        },
      });
      setTimeout(() => {
        if (get().sessionBestNotice?.serial === serial) {
          set({ sessionBestNotice: null });
        }
      }, SESSION_BEST_NOTICE_MS);
    }
    const lapStart = state.activeLap?.startTime ?? Number.MAX_SAFE_INTEGER;
    const lapJustStarted =
      lapStart <= playerSessionTime &&
      playerSessionTime - lapStart < SESSION_BEST_SWAP_WINDOW_SEC;
    if (state.referenceLap && playerOnTrack && !ownLap && !lapJustStarted) {
      set({ pendingReference: lap });
    } else {
      set({ referenceLap: lap, referenceError: null, pendingReference: null });
    }
  },

  setReferenceFromSource: async (bridge, kind) => {
    sessionLoadInFlight = false;
    queuedSessionBest = null;
    if (get().pendingReference) set({ pendingReference: null });
    if (kind !== 'session' && get().sessionBestNotice) {
      set({ sessionBestNotice: null });
    }
    if (kind === 'session') {
      const generation = ++referenceGeneration;
      if (!bridge) {
        set({
          referenceLap: null,
          referenceError: SESSION_BEST_NEEDS_APP_KEY,
          referenceSource: kind,
        });
        return;
      }
      sessionLoadInFlight = true;
      try {
        const lap = await loadSessionBest(bridge, get);
        if (generation !== referenceGeneration) return;
        set({
          referenceLap: lap,
          referenceError: lap ? null : SESSION_BEST_WAITING_KEY,
          referenceSource: kind,
        });
      } catch (e) {
        if (generation !== referenceGeneration) return;
        logger.warn('[LapTrace] Failed to load the session best', e);
        set({
          referenceLap: null,
          referenceError: 'reference.loadFailed',
          referenceSource: kind,
        });
      }
      sessionLoadInFlight = false;
      const queued = takeQueuedSessionBest();
      if (queued) await get().receiveSessionBest(...queued);
      return;
    }

    if (!bridge) {
      // The browser source has no way to read a stored lap. For 'best' that is
      // survivable — a lap driven in this view is promoted in memory and drawn
      // — but an import can never arrive, and leaving the widget on its
      // "recording" message would suggest one is on the way.
      if (kind === 'optimal') {
        referenceGeneration++;
        const record = optimalRecord(get());
        set({
          referenceLap: record ? hydrateLapTrace(record) : null,
          referenceError: null,
          referenceSource: kind,
        });
      } else if (kind !== 'best') {
        referenceGeneration++;
        set({
          referenceLap: null,
          referenceError: IMPORTED_LAP_NEEDS_APP_KEY,
          referenceSource: kind,
        });
      } else if (get().referenceSource !== 'best') {
        referenceGeneration++;
        const { trackId, carPath } = get();
        const recorded =
          promotedBest &&
          promotedBest.trackId === trackId &&
          promotedBest.carPath === carPath
            ? promotedBest
            : null;
        set({
          referenceLap: recorded ? hydrateLapTrace(recorded) : null,
          referenceError: null,
          referenceSource: kind,
        });
      }
      return;
    }

    const generation = ++referenceGeneration;
    const optimalAt = optimalReferenceGeneration;
    const isCurrent = () => {
      if (generation !== referenceGeneration) return false;
      if (kind !== 'optimal' || optimalAt === optimalReferenceGeneration) {
        return true;
      }
      const built = optimalRecord(get());
      set({
        referenceLap: built ? hydrateLapTrace(built) : null,
        referenceError: null,
        referenceSource: kind,
      });
      return false;
    };
    if (kind === 'best') bestReadGeneration = generation;

    // Both import sources are single global slots, not scoped to the live
    // session's track/car, so they are reachable even before a session has
    // ever initialized this store. 'best' and 'optimal' are keyed to what is
    // being driven, because they were driven here.
    const importedSlot =
      kind === 'best' || kind === 'optimal'
        ? undefined
        : importedLapSlots[kind];
    const { trackId, carPath } = importedSlot ?? get();
    if (trackId === null || !carPath) return;

    try {
      const stored = await bridge.getLapTrace(trackId, carPath, kind);
      if (!isCurrent()) return;
      const built = kind === 'optimal' ? optimalRecord(get()) : null;
      if (built) {
        const adaptedStored = stored ? adaptStoredRecord(stored, get()) : null;
        const shown =
          adaptedStored && adaptedStored.lapTimeSec <= built.lapTimeSec
            ? adaptedStored
            : built;
        set({
          referenceLap: hydrateLapTrace(shown),
          referenceError: null,
          referenceSource: kind,
        });
        return;
      }
      if (stored) {
        const adapted = adaptStoredRecord(stored, get());
        if (adapted) {
          set({
            referenceLap: hydrateLapTrace(adapted),
            referenceError: null,
            referenceSource: kind,
          });
          return;
        }
      }
      set({
        referenceLap: null,
        referenceError: importedSlot?.missingKey ?? null,
        referenceSource: kind,
      });
    } catch (e) {
      if (!isCurrent()) return;
      logger.warn(`[LapTrace] Failed to load ${kind} reference lap`, e);
      set({
        referenceLap: null,
        referenceError: importedSlot?.missingKey ?? 'reference.loadFailed',
        referenceSource: kind,
      });
    }
  },

  /**
   * Drop the stored lap for an import source and take it off screen.
   *
   * Called whenever an import fails. Leaving the previous import in place
   * looks like the new file loaded and came out wrong: the two slots are
   * global, so an older lap from a different circuit is rescaled to the
   * current track length and draws a trace that lines up with nothing. Better
   * to show the "nothing imported" message and the error beside it.
   */
  discardImportedLap: async (bridge, kind) => {
    const { trackId, carPath, missingKey } = importedLapSlots[kind];
    try {
      await bridge.clearLapTrace(trackId, carPath, kind);
    } catch (e) {
      logger.warn(`[LapTrace] Failed to clear the stored ${kind} lap`, e);
    }

    if (get().referenceSource === kind) {
      referenceGeneration++;
      set({
        referenceLap: null,
        referenceError: missingKey,
      });
    }
    // Always, not just when this window was showing it: the lap is gone from
    // disk, and Settings — which does this on the Clear links — has no live
    // reference of its own to clear.
    bridge.notifyReferenceUpdated?.();
  },

  ...createLapImportActions(set, get),

  cancelOptimalReload: () => {
    optimalReloadGeneration++;
    optimalWriteGeneration++;
    optimal.seed(null);
  },

  reloadOptimalLap: async (bridge) => {
    const { trackId, carPath } = get();
    if (!bridge || trackId == null || trackId <= 0 || !carPath) return;
    const generation = sessionGeneration;
    const optimalRead = optimalGeneration;
    const optimalReload = ++optimalReloadGeneration;
    optimal.begin();
    try {
      const stored = await bridge.getLapTrace(trackId, carPath, 'optimal', {
        strict: true,
      });
      if (generation !== sessionGeneration) return;
      if (optimalRead !== optimalGeneration) return;
      if (optimalReload !== optimalReloadGeneration) return;
      const adapted = stored ? adaptStoredRecord(stored, get()) : null;
      const storedLap = adapted && adapted.lapTimeSec > 0 ? adapted : null;
      optimal.seed(storedLap);
      set({ optimalComplete: optimal.isComplete });
      const record = optimalRecord(get());
      if (!record) return;
      optimalReferenceGeneration++;
      if (get().referenceSource === 'optimal') {
        set({ referenceLap: hydrateLapTrace(record), referenceError: null });
      }
      if (!storedLap) saveOptimalRecord(bridge, record);
    } catch (e) {
      if (generation !== sessionGeneration) return;
      logger.warn('[LapTrace] Failed to reload stored optimal lap', e);
    }
  },

  reloadBestLapTime: async (bridge) => {
    const { trackId, carPath } = get();
    if (!bridge || trackId == null || trackId <= 0 || !carPath) return;
    const generation = sessionGeneration;
    const reload = ++reloadGeneration;
    if (!reloadingBest) loadedBeforeReload = get().bestLapLoaded;
    reloadingBest = true;
    set({ bestLapLoaded: false });
    try {
      const stored = await bridge.getLapTrace(trackId, carPath, 'best');
      if (generation !== sessionGeneration || reload !== reloadGeneration) {
        return;
      }
      reloadingBest = false;
      const held = takeHeldBest();
      const adapted = stored ? adaptStoredRecord(stored, get()) : null;
      const storedTime =
        adapted && adapted.lapTimeSec > 0
          ? adapted.lapTimeSec
          : Number.POSITIVE_INFINITY;
      const { bestLapTimeSec: localTime, referenceSource } = get();
      const threshold = Math.min(storedTime, localTime);
      if (
        held &&
        held.lapTimeSec < threshold &&
        held.trackId === trackId &&
        held.carPath === carPath
      ) {
        promoteBest(set, get, bridge, held, { bestLapLoaded: true });
        return;
      }
      if (storedTime <= localTime) {
        const showStored = adapted && referenceSource === 'best';
        if (showStored) invalidateBestRead();
        set({
          bestLapLoaded: true,
          bestLapTimeSec: storedTime,
          ...(showStored
            ? { referenceLap: hydrateLapTrace(adapted), referenceError: null }
            : {}),
        });
        return;
      }
      const unsaved =
        promotedBest &&
        promotedBest.lapTimeSec === localTime &&
        promotedBest.trackId === trackId &&
        promotedBest.carPath === carPath
          ? promotedBest
          : null;
      if (!unsaved) {
        set({ bestLapLoaded: true, bestLapTimeSec: storedTime });
        return;
      }
      set({ bestLapLoaded: true });
      bridge
        .saveLapTrace(trackId, carPath, 'best', unsaved)
        .catch((e: Error) =>
          logger.error('[LapTrace] Failed to save best lap', e)
        );
    } catch (e) {
      if (generation !== sessionGeneration || reload !== reloadGeneration) {
        return;
      }
      reloadingBest = false;
      heldBest = null;
      logger.warn('[LapTrace] Failed to reload stored best lap', e);
    }
  },

  cancelBestLapReload: () => {
    if (!reloadingBest) return;
    reloadGeneration++;
    reloadingBest = false;
    const held = takeHeldBest();
    set({ bestLapLoaded: loadedBeforeReload });
    if (held && loadedBeforeReload && held.lapTimeSec < get().bestLapTimeSec) {
      promoteBest(set, get, undefined, held);
    }
  },

  clearBestLap: async (bridge) => {
    promotedBest = null;
    heldBest = null;
    const { trackId, carPath, referenceSource } = get();
    if (referenceSource === 'best') referenceGeneration++;
    if (bridge && trackId != null && trackId > 0 && carPath) {
      try {
        await bridge.clearLapTrace(trackId, carPath, 'best');
      } catch (e) {
        logger.warn('[LapTrace] Failed to clear stored best lap', e);
      }
    }
    // Reset the promotion threshold so the next clean lap becomes the new best,
    // and drop the on-screen reference when it is the best being shown. The
    // slot is known to be empty now, so promotion is unblocked even if the
    // load that would normally confirm that had failed.
    set({
      bestLapLoaded: true,
      bestLapTimeSec: Number.POSITIVE_INFINITY,
      pendingBest: null,
      ...(referenceSource === 'best'
        ? { referenceLap: null, referenceError: null }
        : {}),
    });
  },

  setOptimalSegments: (spans) => {
    optimal.setSegments(spans, get().trackLengthM);
    if (get().optimalComplete !== optimal.isComplete) {
      set({ optimalComplete: optimal.isComplete });
    }
  },

  setCornerDetection: (options) => {
    cornerDetection = options;
  },

  reloadDetectedCorners: async (bridge) => {
    if (!bridge || get().trackId === null) return;
    const generation = sessionGeneration;
    const reload = ++cornersReloadGeneration;
    const current = () =>
      generation === sessionGeneration && reload === cornersReloadGeneration;
    if (!reloadingCorners) cornersLoadedBeforeReload = cornersLoaded;
    reloadingCorners = true;
    cornersLoaded = false;
    try {
      const stored = await readStoredCorners(bridge, get());
      if (!current()) return;
      cornersSavable = true;
      if (stored) {
        knownCorners = stored;
        showKnownCorners(set, get);
      } else if (knownCorners.laps > 0) {
        saveKnownCorners(bridge, get());
      }
    } catch (e) {
      if (!current()) return;
      cornersSavable = false;
      logger.warn('[LapTrace] Failed to reload detected corners', e);
    }
    reloadingCorners = false;
    cornersLoaded = true;
  },

  cancelDetectedCornersReload: () => {
    if (!reloadingCorners) return;
    cornersReloadGeneration++;
    reloadingCorners = false;
    cornersLoaded = cornersLoadedBeforeReload;
  },

  clearOptimalLap: async (bridge) => {
    const { trackId, carPath, referenceSource } = get();
    optimalGeneration++;
    optimalReferenceGeneration++;
    // A build queued at the last line must not save what was just cleared.
    optimalTaskToken++;
    optimal.restart();
    set({ optimalComplete: false });
    if (referenceSource === 'optimal') {
      set({ referenceLap: null, referenceError: null });
    }
    if (bridge && trackId != null && trackId > 0 && carPath) {
      try {
        await bridge.clearLapTrace(trackId, carPath, 'optimal');
      } catch (e) {
        logger.warn('[LapTrace] Failed to clear stored optimal lap', e);
      }
    }
  },

  reset: () => {
    // An optimal lap still queued at the last line is built and saved now,
    // against the session it belongs to, before that is cleared.
    runPendingLapTraceWork();
    optimal.setSegments([], 0);
    optimal.clear();
    knownCorners = NO_DETECTED_CORNERS;
    cornersToShow = false;
    cornersLoaded = false;
    cornersSavable = false;
    reloadingCorners = false;
    promotedBest = null;
    reloadingBest = false;
    heldBest = null;
    sessionGeneration++;
    referenceGeneration++;
    playerOnTrack = false;
    playerSessionTime = Number.NEGATIVE_INFINITY;
    sessionLoadInFlight = false;
    queuedSessionBest = null;
    set({
      trackId: null,
      trackConfigName: '',
      carPath: '',
      trackLengthM: 0,
      activeLap: null,
      referenceLap: null,
      referenceError: null,
      demoReference: null,
      referenceSource: 'best',
      bestLapTimeSec: Number.POSITIVE_INFINITY,
      bestLapLoaded: false,
      pendingBest: null,
      pendingReference: null,
      sessionBestNotice: null,
      detectedCorners: NO_DETECTED_CORNERS.corners,
      detectionLaps: 0,
      optimalComplete: false,
    });
  },

  showDemoReference: (record) =>
    set((state) => {
      if (state.referenceLap) return state;
      const lap = hydrateLapTrace(record);
      const fillTrackLength = !(state.trackLengthM > 0);
      return {
        referenceLap: lap,
        referenceError: null,
        trackLengthM: fillTrackLength
          ? record.trackLengthM
          : state.trackLengthM,
        demoReference: {
          lap,
          previousTrackLengthM: fillTrackLength ? state.trackLengthM : null,
          previousReferenceError: state.referenceError,
        },
      };
    }),

  hideDemoReference: () =>
    set((state) => {
      const demo = state.demoReference;
      if (!demo) return state;
      if (state.referenceLap !== demo.lap) return { demoReference: null };
      return {
        demoReference: null,
        referenceLap: null,
        referenceError: demo.previousReferenceError,
        trackLengthM:
          demo.previousTrackLengthM !== null &&
          state.trackLengthM === demo.lap.trackLengthM
            ? demo.previousTrackLengthM
            : state.trackLengthM,
      };
    }),
}));

/**
 * Progress through the lap currently being recorded, in whole percent: what
 * the widget shows, so it re-renders once per percent rather than on every
 * notification of the lap in progress.
 */
export const useLapTraceRecordingPercent = (): number =>
  useLapTraceStore((s) =>
    s.activeLap && s.trackLengthM > 0
      ? Math.round(
          Math.min(
            1,
            Math.max(0, s.activeLap.samples.lastDistanceM()) / s.trackLengthM
          ) * 100
        )
      : 0
  );

/**
 * Why the lap in progress can no longer become the reference, or null while
 * it still can.
 *
 * Returns a primitive on purpose. `activeLap` is mutated in place and
 * republished under the same object identity, so a selector returning the lap
 * itself would never re-render — the same reason
 * `useLapTraceRecordingPercent` returns a number.
 */
export const useLapTraceInvalidReason = (): LapInvalidReason | null =>
  useLapTraceStore((s) => s.activeLap?.invalidReason ?? null);
