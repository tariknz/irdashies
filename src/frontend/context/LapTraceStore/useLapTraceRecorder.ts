import { useEffect, useMemo, useRef } from 'react';
import type {
  LapTraceBridge,
  LapTraceSource,
  Session,
  SessionBestLapSnapshot,
} from '@irdashies/types';
import logger from '@irdashies/utils/logger';
import { useSessionStore } from '../SessionStore/SessionStore';
import { findSessionDriver } from '../SessionStore/leagueView';
import { getChannelSnapshotStore } from '../ChannelStore/ChannelSnapshotStore';
import { useLapTraceStore } from './LapTraceStore';
import { useLovelyTrackData } from '../shared/useLovelyTrackData';
import { useLapCorners } from './useLapCorners';
import { BRAKE_CUE_MIN_PEAK_DEFAULT } from '@irdashies/domain/lapTrace/brakeCuePoints';
import { segmentSpans } from '@irdashies/domain/lapTrace/optimalLap';

const readOnlyBridges = new WeakMap<LapTraceBridge, LapTraceBridge>();

const readOnly = (bridge: LapTraceBridge): LapTraceBridge => {
  let wrapped = readOnlyBridges.get(bridge);
  if (!wrapped) {
    wrapped = {
      ...bridge,
      saveLapTrace: async () => undefined,
      clearLapTrace: async () => undefined,
      saveDetectedCorners: async () => undefined,
    };
    readOnlyBridges.set(bridge, wrapped);
  }
  return wrapped;
};

const recorderBridge = (persist: boolean) => {
  const bridge = window.lapTraceBridge;
  return bridge && !persist ? readOnly(bridge) : bridge;
};

/**
 * Feeds the lap trace recorder from telemetry.
 *
 * One channel, `lap-trace.sample`, carries everything the recorder needs from
 * a single telemetry frame — pedals, speed, position and time co-sampled — so
 * each sample goes into the store exactly as the sim measured it. (Pairing
 * pedals from one channel with a position from another would tag every sample
 * with a position up to a delivery interval stale.)
 *
 * Subscribes to the stores directly rather than through hooks: this runs
 * at telemetry rate and a hook subscription would re-run as a React dependency
 * on every frame. All mutable state lives in a ref, and the per-frame body does
 * no allocation — it appends to typed arrays and compares a few scalars.
 */
export const useLapTraceRecorder = (
  referenceSource: LapTraceSource,
  persist = true,
  /** The Minimum Brake Pressure setting: what counts as a braking zone. */
  minBrakePeak = BRAKE_CUE_MIN_PEAK_DEFAULT
) => {
  const sourceRef = useRef(referenceSource);

  // The optimal lap is cut into one segment per corner. The inputs change with
  // the track, or when a corner is detected or removed, never per frame.
  const { sections } = useLovelyTrackData();
  const trackLengthM = useLapTraceStore((state) => state.trackLengthM);
  const trackId = useLapTraceStore((state) => state.trackId);
  const trackConfigName = useLapTraceStore((state) => state.trackConfigName);
  const { corners, source } = useLapCorners(sections);
  // Laps are judged for corners only where nothing else supplies them.
  const detecting = source === 'braking';
  useEffect(() => {
    useLapTraceStore
      .getState()
      .setCornerDetection(detecting ? { minPeak: minBrakePeak } : null);
  }, [detecting, minBrakePeak]);
  const segments = useMemo(
    () => segmentSpans(corners, trackLengthM),
    [corners, trackLengthM]
  );
  useEffect(() => {
    useLapTraceStore.getState().setOptimalSegments(segments);
  }, [segments, trackId, trackConfigName]);
  sourceRef.current = referenceSource;
  const persistRef = useRef(persist);
  persistRef.current = persist;
  const persisted = useRef(persist);

  useEffect(() => {
    const wasPersisting = persisted.current;
    persisted.current = persist;
    if (persist && !wasPersisting) {
      const { reloadBestLapTime, reloadOptimalLap, reloadDetectedCorners } =
        useLapTraceStore.getState();
      void reloadDetectedCorners(window.lapTraceBridge);
      void reloadBestLapTime(window.lapTraceBridge);
      void reloadOptimalLap(window.lapTraceBridge);
    } else if (!persist && wasPersisting) {
      const {
        cancelBestLapReload,
        cancelOptimalReload,
        cancelDetectedCornersReload,
      } = useLapTraceStore.getState();
      cancelDetectedCornersReload();
      cancelBestLapReload();
      cancelOptimalReload();
    }
  }, [persist]);

  const sessionRef = useRef({
    trackId: -1,
    trackConfigName: '',
    carPath: '',
    trackLengthM: -1,
    sessionNum: -1,
    subSessionId: -1,
  });

  useEffect(() => {
    const bridge = window.lapTraceBridge;
    const writer = () => recorderBridge(persistRef.current);
    const { initialize, collectPlayerFrame, setReferenceFromSource, reset } =
      useLapTraceStore.getState();

    // The ref holds a stable object that is mutated in place, never reassigned,
    // so capturing it here is safe and keeps the cleanup honest.
    const s = sessionRef.current;

    // Guards the recovery path below only: a session change always bootstraps,
    // but the "store looks reset" check runs at telemetry rate and must not
    // queue a bootstrap per frame while one is already under way.
    let bootstrapping = false;

    const bootstrap = async (
      trackId: number,
      trackConfigName: string,
      carPath: string,
      trackLengthM: number
    ) => {
      bootstrapping = true;
      try {
        await initialize(
          writer(),
          trackId,
          trackConfigName,
          carPath,
          trackLengthM
        );
        await setReferenceFromSource(writer(), sourceRef.current);
      } finally {
        bootstrapping = false;
      }
    };

    /**
     * Has the store been emptied under us?
     *
     * useResetOnDisconnect clears the lap-trace store when the sim goes away,
     * but this hook's cached identity survives — so reconnecting to the same
     * track, car and subsession matches the identity below and would skip the
     * bootstrap, leaving the store with no active lap and the recorder
     * silently idle until the widget remounts.
     */
    const storeIsIdle = () => {
      const { trackId, activeLap } = useLapTraceStore.getState();
      return trackId === null || activeLap === null;
    };

    const onSession = (state: { session: Session | null }) => {
      const session = state.session;
      if (!session) return;

      const trackId = session.WeekendInfo?.TrackID ?? -1;
      const carPath =
        findSessionDriver(session.DriverInfo, session.DriverInfo?.DriverCarIdx)
          ?.CarPath ?? '';

      // Both are required for the storage key — recording before the driver is
      // known would file lap 1 under the wrong car.
      if (trackId <= 0 || !carPath) return;

      const trackConfigName = session.WeekendInfo?.TrackConfigName ?? '';
      const subSessionId = session.WeekendInfo?.SubSessionID ?? -1;

      const lengthStr = session.WeekendInfo?.TrackLength;
      const [val, unit] = lengthStr?.split(' ') ?? [];
      const trackLengthM =
        unit === 'km' ? parseFloat(val) * 1000 : parseFloat(val);
      if (!Number.isFinite(trackLengthM) || trackLengthM <= 0) return;

      if (
        trackId === s.trackId &&
        trackConfigName === s.trackConfigName &&
        carPath === s.carPath &&
        trackLengthM === s.trackLengthM &&
        subSessionId === s.subSessionId &&
        !storeIsIdle()
      ) {
        return;
      }

      // Diagnostic: identify exactly which field triggered the reset — fires
      // on real session changes too, but pinpoints the field when this fires
      // unexpectedly mid-session with no disconnect in between.
      const changed: string[] = [];
      if (trackId !== s.trackId) {
        changed.push(`trackId ${s.trackId}->${trackId}`);
      }
      if (trackConfigName !== s.trackConfigName) {
        changed.push(
          `trackConfigName "${s.trackConfigName}"->"${trackConfigName}"`
        );
      }
      if (carPath !== s.carPath) {
        changed.push(`carPath "${s.carPath}"->"${carPath}"`);
      }
      if (trackLengthM !== s.trackLengthM) {
        changed.push(`trackLengthM ${s.trackLengthM}->${trackLengthM}`);
      }
      if (subSessionId !== s.subSessionId) {
        changed.push(`subSessionId ${s.subSessionId}->${subSessionId}`);
      }
      logger.info(
        `[LapTrace] Session changed, initializing recorder... (${changed.join(', ')})`
      );
      Object.assign(s, {
        trackId,
        trackConfigName,
        carPath,
        trackLengthM,
        subSessionId,
      });
      void bootstrap(trackId, trackConfigName, carPath, trackLengthM);
    };

    const unsubSession = useSessionStore.subscribe(onSession);
    // Seed from what the store already holds. `subscribe` only fires on later
    // changes, and the session providers live outside the hide wrapper, so a
    // recorder remounted after Alt+H would otherwise sit idle until iRacing
    // next republished its session — which in a solo stint may be never. The
    // identity comparison above makes this a no-op when nothing changed.
    onSession(useSessionStore.getState());

    const channelBridge = window.channelBridge;
    const sampleStore = getChannelSnapshotStore(
      'lap-trace.sample',
      channelBridge
    );
    // Object.is is a safe equality here: IPC structured-clones every delivery
    // into a fresh object, so each frame is a change and none is skipped.
    const sampleSelection = sampleStore.createSelection(
      (c) => c,
      Object.is,
      60
    );

    const onSample = () => {
      const sample = sampleSelection.getSnapshot();
      if (!sample) return;
      if (s.trackId <= 0) return;

      // Frames can resume before the session data is republished (a reconnect
      // to the very same session publishes no change at all), so the reset is
      // also recovered from here — otherwise every frame would be dropped by
      // collectPlayerFrame for want of an active lap.
      if (!bootstrapping && storeIsIdle()) {
        logger.info('[LapTrace] Store was reset, re-initializing recorder...');
        void bootstrap(s.trackId, s.trackConfigName, s.carPath, s.trackLengthM);
        return;
      }

      // Re-showing a window reactivates its processor, whose initial snapshot
      // has no session number yet. Unknown values are not session transitions:
      // keep the last known identity until an actual telemetry frame arrives.
      const sessionNum = sample.sessionNum;
      if (
        sessionNum !== null &&
        Number.isInteger(sessionNum) &&
        sessionNum >= 0 &&
        sessionNum !== s.sessionNum
      ) {
        if (s.sessionNum !== -1) {
          logger.info(
            `[LapTrace] SessionNum changed to ${sessionNum}, restarting recorder...`
          );
          void bootstrap(
            s.trackId,
            s.trackConfigName,
            s.carPath,
            s.trackLengthM
          );
        }
        s.sessionNum = sessionNum;
      }

      collectPlayerFrame(writer(), sample);
    };

    const unsubSamples = sampleSelection.subscribe(onSample);

    // Settings runs in its own window/store: when it imports or clears a lap,
    // main relays it here so the overlay re-reads from disk without a hide/show.
    const unsubReferenceUpdated = bridge?.onReferenceUpdated?.(() => {
      const { setReferenceFromSource } = useLapTraceStore.getState();
      void setReferenceFromSource(writer(), sourceRef.current);
    });
    const unsubClearBest = bridge?.onClearBestLap?.(() => {
      void useLapTraceStore.getState().clearBestLap(writer());
    });
    const unsubClearOptimal = bridge?.onClearOptimalLap?.((key) => {
      const { trackId, carPath, clearOptimalLap } = useLapTraceStore.getState();
      if (trackId !== key.trackId || carPath !== key.carPath) return;
      void clearOptimalLap(writer());
    });

    return () => {
      unsubSession();
      unsubSamples();
      unsubReferenceUpdated?.();
      unsubClearBest?.();
      unsubClearOptimal?.();
      reset();
      s.trackId = -1;
      s.sessionNum = -1;
    };
  }, []);

  // Reload the reference when the user switches source in settings, or when the
  // optimal lap can be shown from now on. A browser source has no bridge: the
  // store then shows the lap it built itself.
  useEffect(() => {
    void useLapTraceStore
      .getState()
      .setReferenceFromSource(
        recorderBridge(persistRef.current),
        referenceSource
      );
  }, [referenceSource]);

  useEffect(() => {
    if (referenceSource !== 'session') return;
    const channelBridge = window.channelBridge;
    if (!channelBridge || !window.lapTraceBridge) return;
    const selection = getChannelSnapshotStore(
      'lap-trace.session-best',
      channelBridge
    ).createSelection(
      (snapshot) =>
        snapshot.watchedCarIdxs.length > 0 ? snapshot.best : undefined,
      sameSessionBest
    );
    let first = true;
    return selection.subscribe(() => {
      const best = selection.getSnapshot();
      if (best === undefined) return;
      const playerCarIdx =
        useSessionStore.getState().session?.DriverInfo?.DriverCarIdx;
      void useLapTraceStore
        .getState()
        .receiveSessionBest(
          recorderBridge(persistRef.current),
          best,
          !first && !best?.restored,
          !!best && !best.restored && best.carIdx === playerCarIdx
        );
      first = false;
    });
  }, [referenceSource]);
};

const sameSessionBest = (
  a: SessionBestLapSnapshot['best'] | undefined,
  b: SessionBestLapSnapshot['best'] | undefined
): boolean =>
  a === b ||
  (!!a &&
    !!b &&
    a.carIdx === b.carIdx &&
    a.lapTimeSec === b.lapTimeSec &&
    a.driverName === b.driverName &&
    a.restored === b.restored);
