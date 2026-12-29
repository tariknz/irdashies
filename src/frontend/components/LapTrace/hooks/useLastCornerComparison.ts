import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LovelyTrackSection } from '@irdashies/types';
import {
  getChannelSnapshotStore,
  subscribeLapFinishing,
  useLapCorners,
  useLapTraceStore,
  useLovelyTrackData,
  type LapCornerSource,
} from '@irdashies/context';
import { useT, type Translate } from '@irdashies/i18n';
import {
  compareCorner,
  cornerRange,
  type CornerRange,
} from '../../../domain/lapTrace/cornerComparison';
import { compareTopBrakingSpeed } from '../../../domain/lapTrace/topBrakingSpeed';
import { useImportedLapCorners } from './useImportedLapCorners';
import type { SamplePoint } from '../../../domain/lapTrace/optimalLap';
import {
  DETECTED_BRAKE_LOOKBACK_M,
  brakePointsWithin,
  detectedSections,
} from '../../../domain/lapTrace/detectedCorners';
import {
  assignCornerBrakePoints,
  brakeReleasesFor,
  compareCornerBrakePoint,
  driverCornerBrakePointM,
} from '../../../domain/lapTrace/cornerBrakePointDelta';
import {
  BRAKE_CUE_MIN_PEAK_DEFAULT,
  selectBrakeCuePoints,
} from '../../../domain/lapTrace/brakeCuePoints';
import { BRAKE_POINT_LOOKBACK_M } from '../layout';

/**
 * How a corner is named in the panel: by its name ('Acque Minerali A') or by
 * its turn number ('T5A').
 */
export type LastCornerLabelStyle = 'name' | 'number';

/**
 * A kept corner. Its id is made unique within a split complex, and it carries
 * no label: the label follows the label style and the language, and neither
 * may restart the comparison that holds the history.
 */
interface PanelCorner extends LovelyTrackSection {
  /** Index of its complex in lap order, for a counted turn number. */
  group: number;
  /** A, B … within a split complex; empty for a corner on its own. */
  suffix: string;
}

/**
 * A completed corner as recorded; its label is added when it is shown. It
 * keeps the corner itself, because a track can give two separate corners the
 * same id, and a corner of another track must not take a label from this one.
 */
type RecordedCorner = Omit<LastCornerEntry, 'label'> & { corner: PanelCorner };

export interface LastCornerEntry {
  sectionId: string;
  /** 'T5A' in number mode, otherwise the corner's name plus any A/B suffix. */
  label: string;
  cornerTimeSec: number;
  timeDeltaSec: number;
  apexSpeedDeltaMs: number;
  /**
   * Metres earlier/later the driver braked than the reference for this
   * corner. Independent of timeDeltaSec/apexSpeedDeltaMs: null here — the
   * reference took this corner flat, or the driver's own application was too
   * far off to pair — leaves the rest of the entry intact.
   */
  brakePointDeltaM: number | null;
  /**
   * Highest speed just before braking for this corner, the driver's minus the
   * reference's. Null when either of them did not brake for it.
   */
  brakingSpeedDeltaMs: number | null;
  /** `Date.now()` at completion, so the panel can retire the hero on a timer. */
  completedAt: number;
}

/**
 * Longest history kept. The panel slices this down to however many entries the
 * driver has configured, so changing that setting neither restarts the channel
 * subscription nor throws away history already collected.
 */
export const MAX_LAST_CORNER_HISTORY = 5;

const EMPTY: LastCornerEntry[] = [];
const NOTHING_RECORDED: RecordedCorner[] = [];
const NO_BRAKE_POINTS = new Float32Array(0);

/**
 * How far past a corner's end the lap has to reach before a comparison that
 * still fails is treated as never going to succeed. A couple of frames' worth
 * of track at any speed: enough to absorb the float32 rounding of the stored
 * sample distances, short enough that a corner is never held back visibly.
 */
const COVERAGE_SETTLE_M = 5;

/** The base a corner is known by before any A/B suffix. */
const baseLabelOf = (section: LovelyTrackSection): string =>
  section.corner_number ?? section.name;

/** A, B, C … then plain numbers past Z, which no real complex reaches. */
const suffixAt = (index: number): string =>
  index < 26 ? String.fromCharCode(65 + index) : String(index + 1);

/**
 * Split the kept sections into corners.
 *
 * A corner is a run of **consecutive** sections sharing a base label. The
 * track data models some complexes as two abutting halves under one name —
 * Imola's Acque Minerali is 0.540-0.575 and 0.575-0.598 — and they are two
 * corners to drive, so they stay two rows and are told apart by an A/B suffix
 * rather than being merged. Consecutive rather than "every section with this
 * name" so two corners that merely share a name on a long circuit (the
 * Nordschleife has several) are not lettered as though they were one complex.
 */
const groupSections = (
  kept: readonly LovelyTrackSection[]
): LovelyTrackSection[][] => {
  const groups: LovelyTrackSection[][] = [];
  for (const section of kept) {
    const current = groups[groups.length - 1];
    if (current && baseLabelOf(current[0]) === baseLabelOf(section)) {
      current.push(section);
    } else {
      groups.push([section]);
    }
  }
  return groups;
};

/**
 * Give the halves of a split complex distinct `section_id`s. The id is a row's
 * identity, and it deliberately depends on neither the label style nor the
 * language, so history survives either being changed.
 */
const splitCorners = (kept: readonly LovelyTrackSection[]): PanelCorner[] =>
  groupSections(kept).flatMap((group, groupIdx) =>
    group.map((section, idx) => {
      const suffix = group.length > 1 ? suffixAt(idx) : '';
      return {
        ...section,
        section_id: suffix
          ? `${section.section_id}_${suffix.toLowerCase()}`
          : section.section_id,
        group: groupIdx,
        suffix,
      };
    })
  );

/**
 * The display label of each corner, parallel to `corners`.
 *
 * Turn numbers come from the track data where it has them, and are otherwise
 * counted off the corners themselves. All-or-nothing rather than per corner:
 * mixing a supplied 'T5' with a counted 5 on one circuit would print the same
 * number twice. Note the counted numbers are not iRacing's — the track-data
 * mapper drops marker-only turns (Imola loses T1, T4, T8, T10, T13, T16, T17
 * and T20 that way), so they count *named* corners.
 */
const labelCorners = (
  corners: readonly PanelCorner[],
  labelStyle: LastCornerLabelStyle,
  t: Translate
): string[] => {
  const numbered = labelStyle === 'number';
  // The first section of each complex names it.
  const firsts = corners.filter(
    (corner, idx) => idx === 0 || corners[idx - 1].group !== corner.group
  );
  const useTrackNumbers = firsts.every((first) => !!first.corner_number);

  return corners.map((corner) => {
    const first = firsts[corner.group];
    const base = numbered
      ? useTrackNumbers
        ? (first.corner_number as string)
        : t('common:turn.short', { number: corner.group + 1 })
      : baseLabelOf(first);
    return numbered
      ? `${base}${corner.suffix}`
      : corner.suffix
        ? `${base} ${corner.suffix}`
        : base;
  });
};

/**
 * The corners the driver most recently completed, newest first, each compared
 * against the reference lap the plot is drawing.
 *
 * Ordinary corners are compared when the recorded samples reach their end.
 * A separate position channel can arrive before the matching sample, so
 * only the recorder determines coverage. For a corner ending at 100%,
 * subscribeLapFinishing supplies the crossing frame before the recorder
 * rewinds the buffer. Both paths reject gaps through samplesCover.
 *
 * Position is read through a direct channel subscription rather than a hook
 * (R2.3): this runs at telemetry rate, and a hook would re-render the widget
 * on every frame. All crossing state lives in refs, and setState fires at most
 * once per corner.
 *
 * Why a history rather than just the last corner: the track data splits a
 * physical complex into many adjacent sections, so nearly half of all
 * transitions give the driver under a second before the next corner starts. A
 * single result flashes past unreadably through any sequence.
 */
const NO_LABELS: string[] = [];

/**
 * Every corner on the current track, in lap order: from the bundled track data
 * or the track's map, or where there is neither, detected from the driver's
 * braking or, until enough laps are driven, from the imported reference lap's.
 */
const useTrackCorners = (
  enabled: boolean,
  brakeCueMinPeak: number
): { corners: PanelCorner[]; source: LapCornerSource } => {
  const { sections } = useLovelyTrackData();
  const { corners: ownCorners, source } = useLapCorners(sections);
  const trackLengthM = useLapTraceStore((s) => s.trackLengthM);
  const imported = useImportedLapCorners(
    enabled && source === 'braking',
    brakeCueMinPeak
  );
  const corners = useMemo(
    () => (imported ? detectedSections(imported, trackLengthM) : ownCorners),
    [imported, ownCorners, trackLengthM]
  );

  return useMemo(
    // Nothing below is worth doing for a panel that is switched off.
    () => ({ corners: enabled ? splitCorners(corners) : [], source }),
    [corners, source, enabled]
  );
};

/** Only the track data names its corners; the others have just a number. */
const labelStyleFor = (
  source: LapCornerSource,
  labelStyle: LastCornerLabelStyle
): LastCornerLabelStyle => (source === 'data' ? labelStyle : 'number');

/** The corner before one, the lap's last for its first; null if it has none. */
const rangeBefore = (
  corners: readonly PanelCorner[],
  idx: number,
  trackLengthM: number
): CornerRange | null => {
  if (corners.length < 2) return null;
  const { start_pct, end_pct } =
    corners[(idx + corners.length - 1) % corners.length];
  return cornerRange(start_pct, end_pct, trackLengthM);
};

/** The label of each corner, parallel to `corners`. */
const useCornerLabels = (
  corners: readonly PanelCorner[],
  labelStyle: LastCornerLabelStyle
): string[] => {
  const t = useT('widgets/laptrace');
  return useMemo(
    () =>
      corners.length === 0 ? NO_LABELS : labelCorners(corners, labelStyle, t),
    [corners, labelStyle, t]
  );
};

/**
 * Every corner name the current track can produce, whether or not it has been
 * driven yet.
 *
 * The panel sizes its name column from this rather than from the history it
 * happens to hold. Sizing to the history would be narrower on average, but the
 * column would then change width as corners came and went, which beside the
 * trace reads as the plot twitching. Pinning it to the track means one width
 * for the whole session: as narrow as that circuit allows, and fixed.
 */
export const useLastCornerLabels = (
  enabled: boolean,
  labelStyle: LastCornerLabelStyle = 'name',
  brakeCueMinPeak: number = BRAKE_CUE_MIN_PEAK_DEFAULT
): string[] => {
  const { corners, source } = useTrackCorners(enabled, brakeCueMinPeak);
  return useCornerLabels(corners, labelStyleFor(source, labelStyle));
};

export const useLastCornerComparison = (
  enabled: boolean,
  labelStyle: LastCornerLabelStyle = 'name',
  /**
   * Peak brake pressure a reference application must reach to count as a braking
   * zone. Supplied by the widget from its settings so this hook and the audible
   * countdown filter the reference lap with the same threshold; left out, it
   * falls back to the same default the countdown would use.
   */
  brakeCueMinPeak: number = BRAKE_CUE_MIN_PEAK_DEFAULT
): LastCornerEntry[] => {
  const referenceLap = useLapTraceStore((s) => s.referenceLap);
  const trackLengthM = useLapTraceStore((s) => s.trackLengthM);

  const { corners, source } = useTrackCorners(enabled, brakeCueMinPeak);
  const labels = useCornerLabels(corners, labelStyleFor(source, labelStyle));
  // A corner detected from braking includes its braking; one from the track
  // data or the map starts after it.
  const detected = source === 'braking';
  const lookbackM = detected
    ? DETECTED_BRAKE_LOOKBACK_M
    : BRAKE_POINT_LOOKBACK_M;

  /**
   * The reference lap's brake point for each corner, parallel to `corners`.
   * Built once per reference lap rather than searched per corner exit, which
   * is both cheaper and the whole reason attribution can be exclusive.
   *
   * The points come from the same filter the audible countdown uses, at the same
   * threshold, so the two features agree on what a braking zone is: a
   * stabilising brush, or raw pedal noise across the 1% event threshold, is not
   * one.
   */
  const cornerBrakePointsM = useMemo(() => {
    const brakePointsM = referenceLap
      ? selectBrakeCuePoints(referenceLap, { minPeak: brakeCueMinPeak })
      : NO_BRAKE_POINTS;
    if (detected) return brakePointsWithin(corners, brakePointsM, trackLengthM);
    return assignCornerBrakePoints({
      cornerStartPcts: corners.map((c) => c.start_pct),
      cornerEndPcts: corners.map((c) => c.end_pct),
      brakePointsM,
      // Where each of those applications ended, so a brake that runs
      // continuously out of one half of a complex into the next is attributed
      // to the half it started in rather than the one it ended in.
      brakeReleasesM: referenceLap
        ? brakeReleasesFor(
            brakePointsM,
            referenceLap.events.brakeOffM,
            trackLengthM,
            BRAKE_POINT_LOOKBACK_M
          )
        : NO_BRAKE_POINTS,
      trackLengthM,
      maxLeadM: BRAKE_POINT_LOOKBACK_M,
    });
  }, [corners, detected, referenceLap, trackLengthM, brakeCueMinPeak]);

  const [entries, setEntries] = useState<RecordedCorner[]>(NOTHING_RECORDED);
  const entriesRef = useRef<RecordedCorner[]>(NOTHING_RECORDED);
  // Read inside the per-frame callback, so it never restarts the subscription.
  const brakePointsRef = useRef(cornerBrakePointsM);
  brakePointsRef.current = cornerBrakePointsM;
  /** Written by a slow track-state subscription; the sample channel omits it. */
  const replayRef = useRef(false);

  const progress = useRef({
    sessionGeneration: -1,
    /** Next corner to report; indexes `corners`. */
    nextIdx: 0,
    /** The lap `nextIdx` belongs to; -1 until pointed at one. */
    lapSerial: -1,
  });

  const publish = useCallback((next: RecordedCorner[]) => {
    entriesRef.current = next;
    setEntries(next);
  }, []);

  /**
   * The no-op when already empty is load-bearing, not a micro-optimisation: the
   * off-track branch runs on every tick while the car sits in the pits, and an
   * array has no identity shortcut the way the old `null === null` had. Without
   * this guard that branch would re-render the widget at telemetry rate.
   */
  const clearHistory = useCallback(() => {
    if (entriesRef.current.length === 0) return;
    publish(NOTHING_RECORDED);
  }, [publish]);

  /**
   * Unshift one fully-formed entry for a corner just completed. A null result
   * means the comparison was untrustworthy (a sample gap across the corner, a
   * reference lap that does not cover it, an implausible delta) — that corner
   * contributes nothing at all, rather than a blank row.
   */
  const addCompletedCorner = useCallback(
    (
      corner: PanelCorner,
      deltas: {
        cornerTimeSec: number;
        timeDeltaSec: number;
        apexSpeedDeltaMs: number;
        brakePointDeltaM: number | null;
        brakingSpeedDeltaMs: number | null;
      } | null
    ) => {
      if (!deltas) return;
      const entry: RecordedCorner = {
        corner,
        sectionId: corner.section_id,
        completedAt: Date.now(),
        ...deltas,
      };
      publish([entry, ...entriesRef.current].slice(0, MAX_LAST_CORNER_HISTORY));
    },
    [publish]
  );

  useEffect(() => {
    if (!enabled || corners.length === 0) return;
    const bridge = window.channelBridge;
    if (!bridge) return;

    const p = progress.current;
    let resuming = false;

    const computeFor = (
      idx: number,
      driverCrossing?: SamplePoint
    ): {
      cornerTimeSec: number;
      timeDeltaSec: number;
      apexSpeedDeltaMs: number;
      brakePointDeltaM: number | null;
      brakingSpeedDeltaMs: number | null;
    } | null => {
      const corner = corners[idx];
      const referenceBrakeM = brakePointsRef.current[idx];
      // Read fresh: the active lap's buffer is reset in place at each lap
      // boundary, so a captured reference risks reading a rewound buffer.
      const { trackLengthM, referenceLap, activeLap } =
        useLapTraceStore.getState();
      if (!referenceLap || !activeLap) return null;
      if (trackLengthM <= 0) return null;

      const comparison = compareCorner({
        startPct: corner.start_pct,
        endPct: corner.end_pct,
        trackLengthM,
        driverSamples: activeLap.samples,
        referenceSamples: referenceLap.samples,
        driverCrossing,
        referenceLapTimeSec: referenceLap.lapTimeSec,
      });
      if (!comparison) return null;

      // Every corner driven is listed. A corner the reference took flat has
      // no brake point to compare against, and simply shows no brake delta
      // rather than being dropped.
      const braking =
        referenceBrakeM === null
          ? null
          : {
              referenceBrakeM,
              trackLengthM,
              driverBrakeOnM: activeLap.events.brakeOnM,
              driverBrakeOnCount: activeLap.events.brakeOnCount,
              cornerStartM: corner.start_pct * trackLengthM,
              cornerEndM: corner.end_pct * trackLengthM,
              lookbackM,
            };

      return {
        cornerTimeSec: comparison.driverTimeSec,
        timeDeltaSec: comparison.timeDeltaSec,
        apexSpeedDeltaMs: comparison.apexSpeedDeltaMs,
        brakePointDeltaM: braking && compareCornerBrakePoint(braking),
        brakingSpeedDeltaMs:
          braking &&
          compareTopBrakingSpeed({
            driverSamples: activeLap.samples,
            referenceSamples: referenceLap.samples,
            driverBrakeM: driverCornerBrakePointM(braking),
            referenceBrakeM: braking.referenceBrakeM,
            previousCorner: rangeBefore(corners, idx, trackLengthM),
          }),
      };
    };

    const store = getChannelSnapshotStore('lap-trace.sample', bridge);
    // The same channel the recorder writes the buffer from, so a corner can
    // never be evaluated against a buffer that is a frame behind the position
    // that triggered it. Object.is is safe: IPC structured-clones every
    // delivery into a fresh object, so no frame is skipped as unchanged.
    const selection = store.createSelection((s) => s, Object.is, 60);

    const onSample = () => {
      const sample = selection.getSnapshot();
      if (!sample) return;

      // Nothing being driven counts, and whatever is on screen is now stale.
      if (!sample.isOnTrack || sample.onPitRoad || replayRef.current) {
        clearHistory();
        p.lapSerial = -1;
        resuming = true;
        return;
      }

      const { trackLengthM, activeLap } = useLapTraceStore.getState();
      if (!activeLap || !(trackLengthM > 0)) return;

      const samples = activeLap.samples;
      if (samples.length === 0) return;

      const lastM = samples.distanceM[samples.length - 1];
      if (activeLap.sessionGeneration !== p.sessionGeneration) {
        clearHistory();
        p.sessionGeneration = activeLap.sessionGeneration;
        p.lapSerial = -1;
      }
      if (activeLap.lapSerial !== p.lapSerial) {
        p.lapSerial = activeLap.lapSerial;
        // The recorder keeps samples through pit road, time off track and
        // replay. Only compare corners entered after live driving resumes.
        // The exit notification can arrive just before its sample is stored.
        const firstM = resuming
          ? Math.max(lastM, sample.lapDistPct * trackLengthM)
          : samples.distanceM[0];
        resuming = false;
        const idx = corners.findIndex(
          (c) => c.start_pct * trackLengthM >= firstM
        );
        p.nextIdx = idx === -1 ? corners.length : idx;
      }

      while (p.nextIdx < corners.length) {
        const idx = p.nextIdx;
        const corner = corners[idx];
        const endM = corner.end_pct * trackLengthM;
        // The finish listener owns 100%, even if the last stored distance
        // rounds up to the line. Other corners wait for sample coverage.
        if (corner.end_pct === 1 || endM > lastM) break;

        const deltas = computeFor(idx);
        if (deltas) {
          p.nextIdx = idx + 1;
          addCompletedCorner(corner, deltas);
          continue;
        }

        // No trustworthy comparison *yet*. Buffer distances are stored as
        // float32, so at the moment the buffer nominally reaches the corner's
        // end it can still round a hair short of it and fail the coverage
        // check. Leave the corner pending and look again next frame rather
        // than discarding it over a rounding error.
        if (lastM < endM + COVERAGE_SETTLE_M) break;
        // Clearly past it now and still not comparable — a sample gap across
        // the corner, or a reference lap that does not cover it. Give up on
        // this one only; the rest of the lap is unaffected.
        p.nextIdx = idx + 1;
      }
    };

    const unsubscribe = selection.subscribe(onSample);

    // The crossing frame starts the next buffer. Time a corner ending at
    // the line while both sides of the crossing are still available.
    const finishIdx = corners.findIndex((corner) => corner.end_pct === 1);
    const unsubscribeFinish =
      finishIdx < 0
        ? undefined
        : subscribeLapFinishing((crossing, frame) => {
            if (!frame.isOnTrack || frame.onPitRoad || replayRef.current) {
              return;
            }
            const { activeLap } = useLapTraceStore.getState();
            if (
              p.sessionGeneration !== activeLap?.sessionGeneration ||
              p.lapSerial !== activeLap.lapSerial ||
              p.nextIdx > finishIdx
            ) {
              return;
            }
            const corner = corners[finishIdx];
            addCompletedCorner(corner, computeFor(finishIdx, crossing));
          });

    // Whether a replay is playing is the one thing the sample channel does not
    // carry. It changes rarely, so it is watched on its own slow selection and
    // parked in a ref rather than re-rendering the widget or gating the
    // per-frame path on a second snapshot read.
    const trackStateStore = getChannelSnapshotStore(
      'track-state.snapshot',
      bridge
    );
    const replaySelection = trackStateStore.createSelection(
      (s) => s.isReplayPlaying,
      Object.is,
      4
    );
    const updateReplay = () => {
      replayRef.current = replaySelection.getSnapshot() ?? false;
    };
    const unsubscribeReplay = replaySelection.subscribe(updateReplay);

    // Subscribing reads cached snapshots without notifying listeners. The
    // recorder can finish this lap before our first sample notification.
    updateReplay();
    onSample();

    return () => {
      unsubscribe();
      unsubscribeFinish?.();
      unsubscribeReplay();
      clearHistory();
      p.nextIdx = 0;
      p.sessionGeneration = -1;
      p.lapSerial = -1;
      replayRef.current = false;
    };
  }, [corners, enabled, lookbackM, clearHistory, addCompletedCorner]);

  // Labelled when shown, so a new label style or language relabels the
  // history instead of clearing it. A corner of another track is not in
  // `corners` and is dropped: it is cleared once the comparison restarts for
  // the new one.
  return useMemo(() => {
    if (entries.length === 0) return EMPTY;
    return entries.flatMap(({ corner, ...entry }) => {
      const idx = corners.indexOf(corner);
      return idx === -1 ? [] : [{ ...entry, label: labels[idx] }];
    });
  }, [entries, corners, labels]);
};
