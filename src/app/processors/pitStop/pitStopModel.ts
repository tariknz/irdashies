import type {
  FuelLapData,
  PitEstimateSource,
  PitRejoinNeighbours,
  PitRejoinPosition,
  PitRuleFamily,
  PitServiceRule,
  PitServiceSample,
  PitStopModelFile,
  PitTransitSample,
  ReferenceLap,
} from '@irdashies/types';
import {
  DEFAULT_STOP_OVERHEAD_SECONDS,
  resolveTableRule,
  ruleFamilyFromTag,
} from './pitServiceRules';

/** Estimates use the median of this many most recent samples. */
export const RECENT_SAMPLES = 5;
const ALL_TYRES = 0b1111;

/** Half-widths of the uncertainty band, in seconds, by source. */
const SPREAD_SECONDS: Record<PitEstimateSource, number> = {
  community: 3,
  override: 0.5,
  learnedCar: 1,
  learnedClass: 2,
  learnedTrack: 3,
  table: 2,
  tableDefault: 3,
  model: 5,
  generic: 8,
  none: 0,
};

/** Braking into and accelerating out of the lane, and in and out of the box. */
export const LANE_MODEL_ALLOWANCE_SECONDS = 6;
const GENERIC_FULL_TANK_SECONDS = 40;
const GENERIC_FOUR_TYRE_SECONDS = 20;
const MIN_FUELLING_LITRES = 1;
const WHOLE_LAP_TOLERANCE_SECONDS = 1e-6;
const DEFAULT_OVERHEAD_SPREAD_SECONDS = 1;
const LEARNED_OVERHEAD_SPREAD_SECONDS = 0.5;
/** Longer stops are usually repairs, with the car driven slowly; not learned. */
export const MAX_LANE_SAMPLE_STATIONARY_SECONDS = 60;
/** Lanes longer than this fraction of a lap are treated as bad detections. */
export const MAX_LANE_FRACTION = 0.25;

export const transitKey = (trackId: number, carId: number) =>
  `${trackId}:${carId}`;
export const serviceKey = (ruleSet: string, carId: number) =>
  `${ruleSet}:${carId}`;

export const median = (values: readonly number[]): number | null => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
};

const wrap01 = (value: number) => ((value % 1) + 1) % 1;

/** Forward distance from `from` to `to`, as a lap fraction in [0, 1). */
export const forwardPct = (from: number, to: number) => wrap01(to - from);

/** Median of lap positions, correct when they straddle start/finish. */
export const circularMedian = (values: readonly number[]): number | null => {
  if (values.length === 0) return null;
  const anchor = values[0];
  const offsets = values.map((value) => {
    const offset = wrap01(value - anchor);
    return offset > 0.5 ? offset - 1 : offset;
  });
  return wrap01(anchor + (median(offsets) as number));
};

/** "5.51 km" or "3.42 mi" to metres; 0 when unreadable. */
export const parseTrackLengthMetres = (value: string | undefined): number => {
  const [amount, unit] = (value ?? '').trim().split(/\s+/);
  const parsed = Number.parseFloat(amount);
  if (!Number.isFinite(parsed)) return 0;
  if (unit === 'km') return parsed * 1000;
  if (unit === 'mi') return parsed * 1609.344;
  return parsed;
};

/** "60.00 kph" or "35.00 mph" to km/h; 0 when unreadable. */
export const parseSpeedKph = (value: string | undefined): number => {
  const [amount, unit] = (value ?? '').trim().split(/\s+/);
  const parsed = Number.parseFloat(amount);
  if (!Number.isFinite(parsed)) return 0;
  return unit === 'mph' ? parsed * 1.609344 : parsed;
};

const recent = <T extends { at: number }>(samples: readonly T[]) =>
  [...samples].sort((a, b) => b.at - a.at).slice(0, RECENT_SAMPLES);

// ---------------------------------------------------------------------------
// Reference lap lookups

export const lapSeconds = (lap: ReferenceLap) => lap.finishTime - lap.startTime;

/** Seconds into the lap at which the reference car reached `pct`. */
export const timeAtPct = (lap: ReferenceLap, pct: number): number | null => {
  const total = lapSeconds(lap);
  if (!(total > 0) || lap.pointsCount <= 0) return null;
  const target = wrap01(pct);

  let lowerPos = 0;
  let lowerTime = 0;
  let upperPos = 1;
  let upperTime = total;
  for (let i = 0; i < lap.pointsCount; i++) {
    const pos = lap.pointPos[i];
    if (pos < 0) continue;
    if (pos <= target) {
      lowerPos = pos;
      lowerTime = lap.times[i];
    } else {
      upperPos = pos;
      upperTime = lap.times[i];
      break;
    }
  }
  if (upperPos <= lowerPos) return lowerTime;
  const ratio = (target - lowerPos) / (upperPos - lowerPos);
  return lowerTime + ratio * (upperTime - lowerTime);
};

/** Reference time to drive forward from `from` to `to`. */
export const spanSeconds = (
  lap: ReferenceLap,
  from: number,
  to: number
): number | null => {
  const total = lapSeconds(lap);
  const a = timeAtPct(lap, from);
  const b = timeAtPct(lap, to);
  if (a === null || b === null || !(total > 0)) return null;
  const span = b - a;
  return span >= 0 ? span : span + total;
};

/** Position the reference car had reached `seconds` into the lap. */
export const pctAtTime = (
  lap: ReferenceLap,
  seconds: number
): number | null => {
  const total = lapSeconds(lap);
  if (!(total > 0)) return null;
  const target = ((seconds % total) + total) % total;

  let lowerPos = 0;
  let lowerTime = 0;
  let upperPos = 1;
  let upperTime = total;
  for (let i = 0; i < lap.pointsCount; i++) {
    const pos = lap.pointPos[i];
    if (pos < 0) continue;
    const time = lap.times[i];
    if (time <= target) {
      lowerPos = pos;
      lowerTime = time;
    } else {
      upperPos = pos;
      upperTime = time;
      break;
    }
  }
  if (upperTime <= lowerTime) return lowerPos;
  const ratio = (target - lowerTime) / (upperTime - lowerTime);
  return wrap01(lowerPos + ratio * (upperPos - lowerPos));
};

// ---------------------------------------------------------------------------
// Lane loss

export interface LaneLossInput {
  file: PitStopModelFile;
  trackId: number;
  carId: number;
  carClassId: number;
  /** Can fill in the player's own stops recorded before a reference existed. */
  reference: ReferenceLap | null;
  entryPct: number | null;
  exitPct: number | null;
  trackLengthMetres: number;
  pitSpeedLimitKph: number;
  nominalLapSeconds?: number;
  community?: { seconds: number; spread: number };
}

export interface Estimate {
  seconds: number;
  nearSeconds: number;
  farSeconds: number;
  source: PitEstimateSource;
}

const transitLoss = (
  sample: PitTransitSample,
  reference: ReferenceLap | null
): number | null => {
  const referenceSeconds =
    sample.referenceSeconds ??
    (sample.source === 'player' && reference
      ? spanSeconds(reference, sample.windowStartPct, sample.windowEndPct)
      : null);
  if (referenceSeconds === null || referenceSeconds <= 0) return null;
  return sample.windowSeconds - sample.stationarySeconds - referenceSeconds;
};

const fromLosses = (
  losses: readonly number[],
  source: PitEstimateSource
): Estimate | null => {
  const mid = median(losses);
  if (mid === null) return null;
  const spread = Math.max(
    SPREAD_SECONDS[source],
    (Math.max(...losses) - Math.min(...losses)) / 2
  );
  return {
    seconds: mid,
    nearSeconds: mid - spread,
    farSeconds: mid + spread,
    source,
  };
};

const lossesFrom = (
  samples: readonly PitTransitSample[],
  reference: ReferenceLap | null
) =>
  recent(
    samples
      .filter(
        (sample) =>
          sample.stationarySeconds <= MAX_LANE_SAMPLE_STATIONARY_SECONDS
      )
      .map((sample) => ({
        at: sample.at,
        loss: transitLoss(sample, reference),
      }))
      .filter(
        (entry): entry is { at: number; loss: number } =>
          entry.loss !== null && entry.loss > 0
      )
  ).map((entry) => entry.loss);

// One opponent's slow approach can shift the projection through a whole pack.
const supportedLoss = (
  samples: readonly PitTransitSample[],
  reference: ReferenceLap | null,
  source: 'learnedCar' | 'learnedClass' | 'learnedTrack'
) => {
  const losses = lossesFrom(samples, reference);
  // With three or more observations the median tolerates a single outlier.
  // With two, require overlapping timing bands even in a wider pool.
  if (
    losses.length < 2 ||
    (losses.length === 2 &&
      Math.abs(losses[0] - losses[1]) > 2 * SPREAD_SECONDS.learnedCar)
  )
    return null;
  return fromLosses(losses, source);
};

export const resolveLaneLoss = (input: LaneLossInput): Estimate | null => {
  const { file, trackId, carId, carClassId, reference } = input;

  const compatible = (sample: PitTransitSample) =>
    !(input.pitSpeedLimitKph > 0) ||
    Math.abs(input.pitSpeedLimitKph - sample.pitSpeedLimitKph) < 1;
  const carSamples = (file.transit[transitKey(trackId, carId)] ?? []).filter(
    compatible
  );
  const player = lossesFrom(
    carSamples.filter((sample) => sample.source === 'player'),
    reference
  );
  if (player.length > 0) return fromLosses(player, 'learnedCar');
  const own = supportedLoss(carSamples, reference, 'learnedCar');
  if (own) return own;

  const prefix = `${trackId}:`;
  const sameTrack: PitTransitSample[] = [];
  for (const [key, samples] of Object.entries(file.transit)) {
    if (key.startsWith(prefix)) sameTrack.push(...samples.filter(compatible));
  }
  const sameClass = supportedLoss(
    sameTrack.filter((sample) => sample.carClassId === carClassId),
    reference,
    'learnedClass'
  );
  if (sameClass) return sameClass;
  if (input.community) {
    const { seconds, spread } = input.community;
    return {
      seconds,
      nearSeconds: Math.max(0, seconds - spread),
      farSeconds: seconds + spread,
      source: 'community',
    };
  }
  return (
    supportedLoss(sameTrack, reference, 'learnedTrack') ?? modelLaneLoss(input)
  );
};

export const modelLaneLoss = (input: LaneLossInput): Estimate | null => {
  const { entryPct, exitPct, reference, trackLengthMetres, pitSpeedLimitKph } =
    input;
  if (entryPct === null || exitPct === null) return null;
  if (!(trackLengthMetres > 0) || !(pitSpeedLimitKph > 0)) return null;
  const fraction = forwardPct(entryPct, exitPct);
  if (fraction <= 0 || fraction > MAX_LANE_FRACTION) return null;
  const onTrack = reference
    ? spanSeconds(reference, entryPct, exitPct)
    : input.nominalLapSeconds && input.nominalLapSeconds > 0
      ? fraction * input.nominalLapSeconds
      : null;
  if (onTrack === null) return null;
  // Only use the trimmed SVG where its endpoints and length were checked
  // against real stops. Other layouts keep the wrapped marker estimate.
  const verified =
    input.trackId === 127 &&
    Math.abs(entryPct - 0.957) < 0.002 &&
    Math.abs(exitPct - 0.088) < 0.002 &&
    Math.abs(trackLengthMetres - 4057) < 50;
  const inLane =
    (verified ? 505.58 : fraction * trackLengthMetres) /
    (pitSpeedLimitKph / 3.6);
  const seconds = inLane - onTrack + LANE_MODEL_ALLOWANCE_SECONDS;
  if (!(seconds > 0)) return null;
  return {
    seconds,
    nearSeconds: Math.max(0, seconds - SPREAD_SECONDS.model),
    farSeconds: seconds + SPREAD_SECONDS.model,
    source: 'model',
  };
};

// ---------------------------------------------------------------------------
// Service

export interface ServiceRuleInput {
  file: PitStopModelFile;
  ruleSet: string;
  carId: number;
  carClassId: number;
  carPath: string;
  tankLitres: number;
}

export interface ResolvedServiceRule {
  rule: PitServiceRule;
  fuelRateSource: PitEstimateSource;
  tyreSource: PitEstimateSource;
  overheadSource: PitEstimateSource;
  tableRow: string | null;
  family: PitRuleFamily;
}

const learnedFuelRate = (samples: readonly PitServiceSample[]) =>
  median(
    recent(
      samples.filter(
        (sample) =>
          sample.fuelSeconds !== null &&
          sample.fuelSeconds > 0 &&
          sample.fuelAddedLitres > MIN_FUELLING_LITRES
      )
    ).map((sample) => sample.fuelAddedLitres / (sample.fuelSeconds as number))
  );

// Check historical data too. A repair timer cannot be subtracted reliably
// because it can overlap refuelling. Fuel flow remains independently useful.
export function overheadExclusion(
  sample: Pick<
    PitServiceSample,
    | 'repairSeconds'
    | 'fastRepair'
    | 'tyresChanged'
    | 'fuelSeconds'
    | 'stationarySeconds'
    | 'fuelAddedLitres'
  >
) {
  if (sample.repairSeconds > 0 || sample.fastRepair) return 'repair';
  if (sample.tyresChanged) return 'tyres requested';
  if (
    sample.stationarySeconds === undefined ||
    !sample.fuelSeconds ||
    sample.fuelSeconds <= 0 ||
    sample.fuelAddedLitres <= MIN_FUELLING_LITRES
  )
    return 'no measured fuel flow';
  const residual = sample.stationarySeconds - sample.fuelSeconds;
  // Allow up to three times the normal stop/release delay.
  return residual < 0 || residual > 3 * DEFAULT_STOP_OVERHEAD_SECONDS
    ? 'unexplained delay'
    : null;
}

const learnedOverhead = (samples: readonly PitServiceSample[]) =>
  median(
    recent(samples.filter((sample) => overheadExclusion(sample) === null))
      .map(
        (sample) =>
          (sample.stationarySeconds as number) - (sample.fuelSeconds as number)
      )
      .filter((value) => value >= 0)
  );

/**
 * Four-tyre time from stops where all four were changed, net of the fixed
 * overhead when the time stopped is known. Under simultaneous rules it is
 * only visible when tyres finished after fuel.
 */
const learnedTyreSeconds = (
  samples: readonly PitServiceSample[],
  sequencing: PitServiceRule['sequencing'],
  overheadSeconds: number
) =>
  median(
    recent(
      samples.filter(
        (sample) =>
          !sample.fastRepair &&
          sample.repairSeconds === 0 &&
          sample.tyresChanged === ALL_TYRES &&
          (sample.fuelSeconds !== null ||
            sample.fuelAddedLitres <= MIN_FUELLING_LITRES)
      )
    )
      .map((sample) => {
        const working =
          sample.stationarySeconds !== undefined
            ? sample.stationarySeconds - overheadSeconds - sample.repairSeconds
            : sample.serviceSeconds - sample.repairSeconds;
        const fuel = sample.fuelSeconds ?? 0;
        if (sequencing === 'fuelThenTyres') return working - fuel;
        return working > fuel + 1 ? working : null;
      })
      .filter(
        (value): value is number =>
          value !== null && value > 0 && value <= 2 * GENERIC_FOUR_TYRE_SECONDS
      )
  );

export const resolveServiceRule = (
  input: ServiceRuleInput
): ResolvedServiceRule => {
  const { file, ruleSet, carId, carClassId, carPath, tankLitres } = input;
  const requested = ruleFamilyFromTag(ruleSet);
  const table = resolveTableRule(carPath, requested, tankLitres);

  const rule: PitServiceRule = table?.rule ?? {
    fuelLitresPerSecond:
      tankLitres > 0 ? tankLitres / GENERIC_FULL_TANK_SECONDS : 2,
    fourTyreSeconds: GENERIC_FOUR_TYRE_SECONDS,
    sequencing: requested === 'default' ? 'fuelThenTyres' : 'simultaneous',
    overheadSeconds: DEFAULT_STOP_OVERHEAD_SECONDS,
  };
  let fuelRateSource: PitEstimateSource = table?.source ?? 'generic';
  let tyreSource: PitEstimateSource = table?.source ?? 'generic';
  let overheadSource: PitEstimateSource = 'generic';

  const own = file.service[serviceKey(ruleSet, carId)] ?? [];
  const prefix = `${ruleSet}:`;
  const sameClass: PitServiceSample[] = [];
  for (const [key, samples] of Object.entries(file.service)) {
    if (!key.startsWith(prefix)) continue;
    sameClass.push(...samples.filter((s) => s.carClassId === carClassId));
  }

  const ownRate = learnedFuelRate(own);
  const classRate = ownRate === null ? learnedFuelRate(sameClass) : null;
  if (ownRate !== null) {
    rule.fuelLitresPerSecond = ownRate;
    fuelRateSource = 'learnedCar';
  } else if (classRate !== null) {
    rule.fuelLitresPerSecond = classRate;
    fuelRateSource = 'learnedClass';
  }

  const override = file.overrides[serviceKey(ruleSet, carId)];

  const ownOverhead = learnedOverhead(own);
  const classOverhead =
    ownOverhead === null ? learnedOverhead(sameClass) : null;
  if (ownOverhead !== null) {
    rule.overheadSeconds = ownOverhead;
    overheadSource = 'learnedCar';
  } else if (classOverhead !== null) {
    rule.overheadSeconds = classOverhead;
    overheadSource = 'learnedClass';
  }
  if (override?.overheadSeconds !== undefined) {
    rule.overheadSeconds = override.overheadSeconds;
    overheadSource = 'override';
  }
  if (override?.sequencing !== undefined) rule.sequencing = override.sequencing;

  const ownTyres = learnedTyreSeconds(
    own,
    rule.sequencing,
    rule.overheadSeconds
  );
  const classTyres =
    ownTyres === null
      ? learnedTyreSeconds(sameClass, rule.sequencing, rule.overheadSeconds)
      : null;
  if (ownTyres !== null) {
    rule.fourTyreSeconds = ownTyres;
    tyreSource = 'learnedCar';
  } else if (classTyres !== null) {
    rule.fourTyreSeconds = classTyres;
    tyreSource = 'learnedClass';
  }

  if (override?.fuelLitresPerSecond !== undefined) {
    rule.fuelLitresPerSecond = override.fuelLitresPerSecond;
    fuelRateSource = 'override';
  }
  if (override?.fourTyreSeconds !== undefined) {
    rule.fourTyreSeconds = override.fourTyreSeconds;
    tyreSource = 'override';
  }

  return {
    rule,
    fuelRateSource,
    tyreSource,
    overheadSource,
    tableRow: table?.rowId ?? null,
    family: table?.family ?? requested,
  };
};

export interface ServiceRequest {
  fuelLitres: number;
  tyres: number;
  repairSeconds: number;
}

const requestsService = (request: ServiceRequest) =>
  request.fuelLitres > 0 || request.tyres > 0 || request.repairSeconds > 0;

/** Time stopped in the box: the fixed overhead plus the work. */
export const serviceSeconds = (
  rule: PitServiceRule,
  request: ServiceRequest
): number => {
  if (!requestsService(request)) return 0;
  const fuel =
    request.fuelLitres > 0 && rule.fuelLitresPerSecond > 0
      ? request.fuelLitres / rule.fuelLitresPerSecond
      : 0;
  const tyres =
    (Math.min(4, Math.max(0, request.tyres)) / 4) * rule.fourTyreSeconds;
  const repair = Math.max(0, request.repairSeconds);
  const work =
    rule.sequencing === 'simultaneous'
      ? Math.max(fuel, tyres) + repair
      : fuel + tyres + repair;
  return rule.overheadSeconds + work;
};

export const serviceEstimate = (
  resolved: ResolvedServiceRule,
  request: ServiceRequest
): Estimate => {
  const seconds = serviceSeconds(resolved.rule, request);
  const usesFuel = request.fuelLitres > 0;
  const usesTyres = request.tyres > 0;
  const overheadSpread = !requestsService(request)
    ? 0
    : resolved.overheadSource === 'generic'
      ? DEFAULT_OVERHEAD_SPREAD_SECONDS
      : LEARNED_OVERHEAD_SPREAD_SECONDS;
  const spread =
    Math.max(
      usesFuel ? SPREAD_SECONDS[resolved.fuelRateSource] : 0,
      usesTyres ? SPREAD_SECONDS[resolved.tyreSource] : 0
    ) + overheadSpread;
  const source =
    usesFuel || !usesTyres ? resolved.fuelRateSource : resolved.tyreSource;
  return {
    seconds,
    nearSeconds: Math.max(0, seconds - spread),
    farSeconds: seconds + spread,
    source,
  };
};

export const tyreCount = (pitSvFlags: number) => {
  let count = 0;
  for (let bit = 0; bit < 4; bit++) if (pitSvFlags & (1 << bit)) count++;
  return count;
};

// ---------------------------------------------------------------------------
// Rejoin point

export interface RejoinOffset {
  /** Fraction of a lap behind the player, whole laps removed. */
  offsetPct: number;
  lapsLost: number;
}

const coordinateLapSeconds = (
  reference: ReferenceLap | null,
  fallbackLapSeconds: number | null
) => (reference ? lapSeconds(reference) : (fallbackLapSeconds ?? 0));

/**
 * Where the player would be `lossSeconds` ago on the reference lap. Other
 * cars are assumed to keep the reference pace, so that is also where the
 * player rejoins relative to traffic.
 */
export const rejoinOffset = (
  playerPct: number,
  lossSeconds: number,
  reference: ReferenceLap | null,
  fallbackLapSeconds: number | null
): RejoinOffset | null => {
  const total = coordinateLapSeconds(reference, fallbackLapSeconds);
  if (!(total > 0) || !Number.isFinite(lossSeconds)) return null;
  const loss = Math.max(0, lossSeconds);
  let lapsLost = Math.floor(loss / total);
  let remainder = loss - lapsLost * total;
  if (total - remainder <= WHOLE_LAP_TOLERANCE_SECONDS) {
    lapsLost += 1;
    remainder = 0;
  }
  if (remainder <= WHOLE_LAP_TOLERANCE_SECONDS)
    return { offsetPct: 0, lapsLost };

  if (!reference) return { offsetPct: remainder / total, lapsLost };

  const now = timeAtPct(reference, playerPct);
  if (now === null) return null;
  const then = pctAtTime(reference, now - remainder);
  if (then === null) return null;
  return { offsetPct: forwardPct(then, playerPct), lapsLost };
};

export interface RaceField {
  playerIdx: number;
  completed: readonly number[];
  classOf: (idx: number) => number | undefined;
}

export interface TrafficInput {
  race?: RaceField;
  sameClass?: (idx: number) => boolean;
  playerPct: number;
  /** The rejoin point behind the player, as published in the snapshot. */
  offsetPct: number;
  lossSeconds: number;
  /** Where the player rejoins; null adds no driving time before the stop. */
  exitPct: number | null;
  reference: ReferenceLap | null;
  /** The same lap used by rejoinOffset to map seconds to track distance. */
  fallbackLapSeconds: number | null;
  /** The player's lap time, the pace it drives to the pit exit at. */
  playerLapSeconds: number;
  carPcts: readonly number[];
  /** Each car's own lap time; 0 or less when unknown. */
  carLapSeconds: (carIdx: number) => number;
  include: (carIdx: number) => boolean;
}

export interface Traffic extends PitRejoinNeighbours {
  position?: PitRejoinPosition;
  classTraffic?: PitRejoinNeighbours;
}

const considerNeighbour = (
  pair: PitRejoinNeighbours,
  carIdx: number,
  gap: number
) => {
  if (gap > 0 && (pair.aheadGap === null || gap < pair.aheadGap)) {
    pair.ahead = carIdx;
    pair.aheadGap = gap;
  } else if (gap <= 0 && (pair.behindGap === null || -gap < pair.behindGap)) {
    pair.behind = carIdx;
    pair.behindGap = -gap;
  }
};

/**
 * The cars just ahead of and behind the player when it rejoins. Each car
 * moves at its own pace until then, so a faster class pulls away and a
 * slower one is caught. Gaps are in seconds on the player's reference lap.
 */
export const projectTraffic = (input: TrafficInput): Traffic => {
  const {
    playerPct,
    offsetPct,
    lossSeconds,
    exitPct,
    reference,
    playerLapSeconds,
    carPcts,
    carLapSeconds,
    include,
  } = input;
  const none: Traffic = {
    ahead: null,
    behind: null,
    aheadGap: null,
    behindGap: null,
  };
  const lap = coordinateLapSeconds(reference, input.fallbackLapSeconds);
  if (!(lap > 0) || !(playerLapSeconds > 0) || !(playerPct >= 0)) return none;

  const between = (from: number, to: number) =>
    reference
      ? (spanSeconds(reference, from, to) ?? forwardPct(from, to) * lap)
      : forwardPct(from, to) * lap;
  const ghost = wrap01(playerPct - offsetPct);
  const driveSeconds = exitPct !== null ? between(playerPct, exitPct) : 0;
  const stopSeconds = Math.max(0, lossSeconds);

  // Neighbours wrap every lap. Race position instead compares absolute
  // progress, including cars a lap down and stops longer than one lap.
  const race = input.race;
  const playerLap = race?.completed[race.playerIdx] ?? -1;
  const playerClass = race?.classOf(race.playerIdx);
  const position =
    playerLap >= 0 && playerClass !== undefined
      ? { classBefore: 1, classAfter: 1, overallBefore: 1, overallAfter: 1 }
      : undefined;
  const playerTime = reference
    ? (timeAtPct(reference, playerPct) ?? playerPct * lap)
    : playerPct * lap;
  const ghostTime = reference
    ? (timeAtPct(reference, ghost) ?? ghost * lap)
    : ghost * lap;
  const result: Traffic = { ...none };
  if (position || input.sameClass) result.classTraffic = { ...none };
  if (position) result.position = position;
  for (let carIdx = 0; carIdx < carPcts.length; carIdx++) {
    const carPct = carPcts[carIdx];
    if (!(carPct >= 0 && carPct <= 1) || carIdx === race?.playerIdx) continue;
    const moving = include(carIdx);
    const carClass = position ? race?.classOf(carIdx) : undefined;
    if (!moving && carClass === undefined) continue;
    const own = moving ? carLapSeconds(carIdx) : 0;
    const pace = own > 0 ? own : playerLapSeconds;
    const carTime = reference
      ? (timeAtPct(reference, carPct) ?? carPct * lap)
      : carPct * lap;
    const paceChange = driveSeconds * (playerLapSeconds / pace - 1);
    const completed = race?.completed[carIdx] ?? -1;
    if (position && carClass !== undefined && completed >= 0) {
      const current = (completed - playerLap) * lap + carTime - playerTime;
      // Another car already in the pits has an unknown release time.
      // Preserve its order until it returns to the racing surface.
      const projected = moving
        ? current + paceChange + (stopSeconds * lap) / pace
        : current;
      // Class rivals are ranked by absolute progress. A leader catching
      // the last car to lap it is still ahead in the race.
      if (moving && carClass === playerClass && result.classTraffic) {
        considerNeighbour(result.classTraffic, carIdx, projected);
      }
      if (current > 0) {
        position.overallBefore++;
        if (carClass === playerClass) position.classBefore++;
      }
      if (projected > 0) {
        position.overallAfter++;
        if (carClass === playerClass) position.classAfter++;
      }
    }
    if (!moving) continue;
    let gap = carTime - ghostTime + paceChange + stopSeconds * (lap / pace - 1);
    gap = ((((gap + lap / 2) % lap) + lap) % lap) - lap / 2;
    considerNeighbour(result, carIdx, gap);
    if (!position && result.classTraffic && input.sameClass?.(carIdx)) {
      considerNeighbour(result.classTraffic, carIdx, gap);
    }
  }
  return result;
};

// ---------------------------------------------------------------------------
// Fuel stop needed

const MIN_FUEL_LAPS = 2;

/**
 * True when the fuel on board will not last the laps left, using the median
 * usage of recent green, valid laps. No margin or trend, unlike the Fuel
 * Calculator. `laps` is newest first, as in the fuel projection snapshot.
 * Null when there is not enough data to say.
 */
export const fuelStopNeeded = (
  fuelLevel: number,
  estimatedLapsRemaining: number,
  hasValidRaceEstimate: boolean,
  laps: readonly FuelLapData[]
): boolean | null => {
  if (!hasValidRaceEstimate || !(estimatedLapsRemaining >= 0)) return null;
  const usage = laps
    .filter(
      (lap) =>
        lap.isValidForCalc &&
        lap.isGreenFlag &&
        !lap.isOutLap &&
        !lap.isInLap &&
        lap.fuelUsed > 0
    )
    .slice(0, RECENT_SAMPLES)
    .map((lap) => lap.fuelUsed);
  if (usage.length < MIN_FUEL_LAPS) return null;
  const perLap = median(usage) as number;
  return fuelLevel < estimatedLapsRemaining * perLap;
};
