import type {
  PitRaceKind,
  PitObservation,
  ReferenceLap,
  Session,
} from '@irdashies/types';
import {
  lapSeconds,
  median,
  projectTraffic,
  rejoinOffset,
  type RaceField,
  type Traffic,
} from './pitStopModel';

export function raceKind(session: Session): PitRaceKind {
  const weekend = session.WeekendInfo;
  if (
    session.DriverInfo?.Drivers?.some(
      (d) =>
        d &&
        !d.CarIsPaceCar &&
        !d.IsSpectator &&
        (d.CarIsAI || d.CarIsAIControlled)
    )
  )
    return 'ai';
  if (weekend?.LeagueID > 0 || weekend?.WeekendOptions?.Unofficial === 1)
    return 'hosted';
  if (
    weekend?.Official === 1 &&
    weekend.SeriesID > 0 &&
    weekend.SubSessionID > 0 &&
    weekend.SimMode === 'full'
  )
    return 'official';
  return weekend?.SubSessionID > 0 ? 'hosted' : 'other';
}

export function officialRace(session: Session, num?: number) {
  return (
    raceKind(session) === 'official' &&
    session.SessionInfo?.Sessions?.some(
      (s) =>
        s.SessionType === 'Race' && (num === undefined || s.SessionNum === num)
    ) === true
  );
}

export interface ObserverField {
  race: RaceField;
  pcts: readonly number[];
  onPitRoad: readonly boolean[];
  laps: ReadonlyMap<number, ReferenceLap>;
}

function project(
  field: ObserverField,
  idx: number,
  loss: number,
  end: number | null,
  projectedPasses?: Uint8Array
) {
  const reference = field.laps.get(idx);
  if (!reference || !reference.isCleanLap) return;
  const playerPct = field.pcts[idx];
  const offset = rejoinOffset(playerPct, loss, reference, null);
  if (!offset) return;
  return projectTraffic({
    race: { ...field.race, playerIdx: idx },
    playerPct,
    offsetPct: offset.offsetPct,
    lossSeconds: loss,
    exitPct: end,
    reference,
    fallbackLapSeconds: null,
    playerLapSeconds: lapSeconds(reference),
    carPcts: field.pcts,
    projectedPasses,
    carLapSeconds: (i) => {
      const lap = field.laps.get(i);
      return lap ? lapSeconds(lap) : 0;
    },
    include: (i) =>
      i !== idx && field.race.classOf(i) !== undefined && !field.onPitRoad[i],
  });
}

interface Entry {
  lap: number;
  classId: number;
  predicted?: Traffic;
  projectedPasses?: Uint8Array;
  revisedClass?: number;
  before?: number;
}

/** A forecast from earlier stops only. No access to an opponent's pit menu. */
export class PitObserver {
  private readonly entries = new Map<number, Entry>();
  private readonly history = new Map<number, { loss: number; end: number }[]>();

  reset() {
    this.entries.clear();
    this.history.clear();
  }

  enter(field: ObserverField, idx: number, lap: number, approachLoss: number) {
    this.entries.delete(idx);
    const classId = field.race.classOf(idx);
    if (classId === undefined || !(lap > 0) || !field.laps.get(idx)?.isCleanLap)
      return;
    const history = this.history.get(classId);
    const typical =
      history && history.length >= 2
        ? median(history.map((row) => row.loss))
        : null;
    const loss = typical === null ? 0 : Math.max(0, typical - approachLoss);
    const projectedPasses =
      typical === null ? undefined : new Uint8Array(field.pcts.length);
    const projection = project(
      field,
      idx,
      loss,
      history?.at(-1)?.end ?? null,
      projectedPasses
    );
    this.entries.set(idx, {
      lap,
      classId,
      before: projection?.position?.classBefore,
      predicted: typical === null ? undefined : projection,
      projectedPasses,
      revisedClass:
        typical === null ? undefined : projection?.position?.classAfter,
    });
  }

  /** A later stop cancels only a pass we predicted at entry. Never
   * re-score the entry forecast or use the order after the car leaves. */
  committed(
    idx: number,
    classId: number | undefined,
    inLane: (i: number) => boolean
  ) {
    for (const [car, entry] of this.entries) {
      if (
        entry.classId === classId &&
        entry.revisedClass !== undefined &&
        entry.projectedPasses?.[idx] &&
        inLane(car)
      ) {
        entry.projectedPasses[idx] = 0;
        entry.revisedClass--;
      }
    }
  }

  finish(
    field: ObserverField,
    idx: number,
    subSessionId: number,
    sessionNum: number,
    loss: number,
    end: number
  ): PitObservation | undefined {
    const entry = this.entries.get(idx);
    this.entries.delete(idx);
    if (!entry || field.race.classOf(idx) !== entry.classId || !(loss > 0))
      return;
    const history = this.history.get(entry.classId) ?? [];
    history.push({ loss, end });
    if (history.length > 15) history.shift();
    this.history.set(entry.classId, history);

    const actual = project(field, idx, 0, null);
    const predicted = entry.predicted;
    const before = predicted?.classTraffic;
    const after = actual?.classTraffic;
    const result: PitObservation = {
      subSessionId,
      sessionNum,
      carIdx: idx,
      lap: entry.lap,
      classBefore: entry.before,
      classAfter: actual?.position?.classAfter,
      predictedClass: predicted?.position?.classAfter,
      revisedClass: entry.revisedClass,
    };
    if (before && after && result.predictedClass && result.classAfter) {
      result.aheadCorrect = before.ahead === after.ahead;
      result.behindCorrect = before.behind === after.behind;
      if (
        result.aheadCorrect &&
        before.aheadGap !== null &&
        after.aheadGap !== null
      )
        result.aheadGapError = before.aheadGap - after.aheadGap;
      if (
        result.behindCorrect &&
        before.behindGap !== null &&
        after.behindGap !== null
      )
        result.behindGapError = before.behindGap - after.behindGap;
    }
    return result;
  }
}
