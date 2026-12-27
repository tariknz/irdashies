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
  PitTransitionLoss,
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
  baseline: 5,
  observed: 3,
  consensus: 3,
  override: 0.5,
  learnedCar: 1,
  learnedClass: 2,
  learnedTrack: 3,
  otherCars: 3,
  table: 2,
  tableDefault: 3,
  model: 5,
  generic: 8,
  none: 0,
};

/** Effective rates in m/s² for a stop without a measured lane time. */
const BRAKING = 9;
const ACCELERATION = 5;
const BRAKING_METRES = 100;
// Combined time lost against constant limiter speed while entering and
// leaving the stall, excluding time counted as stationary by the SDK.
const BOX_LOSS_SECONDS_PER_MPS = 0.1;
const CLOSE_TRAFFIC_SECONDS = 5;
const PACK_GAP_SECONDS = 1;
const GENERIC_FULL_TANK_SECONDS = 40;
const GENERIC_FOUR_TYRE_SECONDS = 20;
const MIN_FUELLING_LITRES = 1;
const WHOLE_LAP_TOLERANCE_SECONDS = 1e-6;
const DEFAULT_OVERHEAD_SPREAD_SECONDS = 1;
const LEARNED_OVERHEAD_SPREAD_SECONDS = 0.5;
const LANE_AGREEMENT_SECONDS = 4;
export const MIN_LANE_SAMPLE_STATIONARY_SECONDS = 2;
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

export const wrap01 = (value: number) => ((value % 1) + 1) % 1;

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
  raceKind?: PitTransitSample['raceKind'];
  maxStationarySeconds?: number;
  nominalLapSeconds?: number;
  catalogue?: { seconds: number; spread: number } & PitTransitionLoss;
  catalogueObserved?: { seconds: number; spread: number };
  baseline?: { seconds: number; spread: number };
}

export interface Estimate extends PitTransitionLoss {
  seconds: number;
  nearSeconds: number;
  farSeconds: number;
  source: PitEstimateSource;
  /** Only the unlearned model needs to replace its braking estimate on approach. */
  brakingSeconds?: number;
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

const eligibleTransits = (
  samples: readonly PitTransitSample[],
  reference: ReferenceLap | null,
  maxStationarySeconds = MAX_LANE_SAMPLE_STATIONARY_SECONDS
) =>
  samples
    .filter(
      (sample) =>
        sample.stationarySeconds >= MIN_LANE_SAMPLE_STATIONARY_SECONDS &&
        sample.stationarySeconds <= maxStationarySeconds
    )
    .map((sample) => ({
      at: sample.at,
      sample,
      loss: transitLoss(sample, reference),
    }))
    .filter(
      (
        entry
      ): entry is { at: number; sample: PitTransitSample; loss: number } =>
        entry.loss !== null && entry.loss > 0
    );

// Compare the same section of the green lap, including start/finish wraps.
// Large delays usually indicate a spin, tow or stale crossing.
export function transitionLoss(
  reference: ReferenceLap | null,
  passage: { roadPct: number; elapsed: number } | undefined,
  cone: number,
  entering: boolean
) {
  if (!passage || !reference) return undefined;
  const green = entering
    ? spanSeconds(reference, passage.roadPct, cone)
    : spanSeconds(reference, cone, passage.roadPct);
  if (green === null || green <= 0) return undefined;
  const loss = passage.elapsed - green;
  return Math.abs(loss) <= 15 ? loss : undefined;
}

export const resolveLaneLoss = (input: LaneLossInput): Estimate | null => {
  const { file, trackId, carId, carClassId, reference, catalogue } = input;
  const player: PitTransitSample[] = [];
  const opponents: PitTransitSample[] = [];
  for (const [key, samples] of Object.entries(file.transit)) {
    if (!key.startsWith(`${trackId}:`)) continue;
    for (const sample of samples) {
      if (
        input.pitSpeedLimitKph > 0 &&
        Math.abs(input.pitSpeedLimitKph - sample.pitSpeedLimitKph) >= 1
      )
        continue;
      if (
        sample.source === 'opponent' &&
        input.raceKind &&
        sample.raceKind !== input.raceKind &&
        (input.raceKind === 'official' || sample.raceKind !== undefined)
      )
        continue;
      (sample.source === 'player' ? player : opponents).push(sample);
    }
  }
  const sameCar = (s: PitTransitSample) => s.carId === carId;
  const sameClass = (s: PitTransitSample) => s.carClassId === carClassId;
  const from = (samples: PitTransitSample[]) =>
    eligibleTransits(samples, reference, input.maxStationarySeconds);
  for (const [match, source] of [
    [sameCar, 'learnedCar'],
    [sameClass, 'learnedClass'],
  ] as const) {
    const eligible = from(player.filter(match));
    const learned = fromLosses(
      recent(eligible).map((e) => e.loss),
      source
    );
    if (!learned) continue;
    for (const leg of ['approachSeconds', 'mergeSeconds'] as const) {
      const seconds = median(
        recent(eligible.filter(({ sample }) => sample[leg] !== undefined)).map(
          ({ sample }) => sample[leg] as number
        )
      );
      if (seconds !== null) learned[leg] = seconds;
    }
    return learned;
  }
  if (catalogue) {
    const { seconds, spread } = catalogue;
    return {
      seconds,
      nearSeconds: Math.max(0, seconds - spread),
      farSeconds: seconds + spread,
      source: 'consensus',
      approachSeconds: catalogue.approachSeconds,
      mergeSeconds: catalogue.mergeSeconds,
    };
  }

  if (input.raceKind === 'official' && input.catalogueObserved) {
    const { seconds, spread } = input.catalogueObserved;
    const band = Math.max(spread, SPREAD_SECONDS.observed);
    return {
      source: 'observed',
      seconds,
      nearSeconds: Math.max(0, seconds - band),
      farSeconds: seconds + band,
    };
  }
  // Even before a reference lap is available, the lane markers and nominal
  // pace can give us a usable estimate. Reserve seeds for gaps in that model.
  const geometry = modelLaneLoss(input);
  if (!geometry && input.baseline) {
    const { seconds, spread } = input.baseline;
    return {
      source: 'baseline',
      seconds,
      nearSeconds: Math.max(0, seconds - spread),
      farSeconds: seconds + spread,
    };
  }

  // Even several AI cars can agree on a much slower route through the lane.
  // Require independent support and check their median against the geometry.
  for (const pool of [
    opponents.filter(sameCar),
    opponents.filter(sameClass),
    opponents,
  ]) {
    const losses = recent(from(pool)).map((e) => e.loss);
    if (
      losses.length < 2 ||
      (losses.length === 2 &&
        Math.abs(losses[0] - losses[1]) > 2 * SPREAD_SECONDS.learnedCar)
    )
      continue;
    const others = median(losses) as number;
    if (!geometry)
      return {
        seconds: others,
        nearSeconds: Math.max(0, others - 5),
        farSeconds: others + 5,
        source: 'otherCars',
      };
    if (Math.abs(others - geometry.seconds) > LANE_AGREEMENT_SECONDS)
      return geometry;
    return fromLosses([(others + geometry.seconds) / 2], 'otherCars');
  }
  return geometry;
};

const ROAD_ATLANTA = { entry: 0.957, exit: 0.088, metres: 505.58 };

/** Only use a surveyed lane on the matching layout and track length. */
export const verifiedLane = (trackId: number, length: number) =>
  trackId === 127 && Math.abs(length - 4057) < 50 ? ROAD_ATLANTA : null;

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
  const lane = verifiedLane(input.trackId, trackLengthMetres);
  const verified =
    lane &&
    Math.abs(entryPct - lane.entry) < 0.002 &&
    Math.abs(exitPct - lane.exit) < 0.002;
  const limit = pitSpeedLimitKph / 3.6;
  const inLane =
    (verified ? lane.metres : fraction * trackLengthMetres) / limit;
  // Compare a speed change at the limiter line with the same section of
  // the racing lap. A slow corner immediately after exit limits the loss.
  const transition = (metres: number, entering: boolean) => {
    const d = Math.min(metres, trackLengthMetres * 0.1);
    const pct = d / trackLengthMetres;
    const start = entering ? entryPct - pct : exitPct;
    const normal = reference
      ? spanSeconds(reference, start, start + pct)
      : null;
    const rate = entering ? BRAKING : ACCELERATION;
    const duration =
      (2 * d) / (limit + Math.sqrt(limit * limit + 2 * rate * d));
    return Math.max(0, duration - (normal ?? (onTrack * pct) / fraction));
  };
  const brakingSeconds = transition(BRAKING_METRES, true);
  // Blend short and longer merges so a single braking point at the
  // end of the pit wall doesn't determine the entire exit penalty.
  const exitSeconds = (transition(100, false) + transition(200, false)) / 2;
  const boxSeconds = limit * BOX_LOSS_SECONDS_PER_MPS;
  const seconds = inLane - onTrack + brakingSeconds + boxSeconds + exitSeconds;
  if (!(seconds > 0)) return null;
  return {
    seconds,
    nearSeconds: Math.max(0, seconds - SPREAD_SECONDS.model),
    farSeconds: seconds + SPREAD_SECONDS.model,
    source: 'model',
    brakingSeconds,
  };
};

/** Replace the part of the braking estimate already covered by telemetry. */
export const adjustModelApproach = (
  lane: Estimate,
  elapsedLoss: number,
  distanceToEntry: number
): Estimate => {
  if (lane.brakingSeconds === undefined || distanceToEntry >= BRAKING_METRES)
    return lane;
  const spent =
    lane.brakingSeconds * (1 - Math.max(0, distanceToEntry) / BRAKING_METRES);
  const delta = elapsedLoss - spent;
  if (lane.seconds + delta <= 0) return lane;
  return {
    ...lane,
    seconds: lane.seconds + delta,
    nearSeconds: Math.max(0, lane.seconds + delta - SPREAD_SECONDS.model),
    farSeconds: lane.farSeconds + delta,
  };
};

// ---------------------------------------------------------------------------
// Service

export interface ServiceRuleInput {
  catalogue?: {
    tenLitreSeconds?: number;
    fuelBaselineSpread?: number;
    tyreBaselineSpread?: number;
    overheadSeconds?: number;
    fourTyreStopSeconds?: number;
  };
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
  fuelBaselineSpread?: number;
  tyreBaselineSpread?: number;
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
    | 'optionalRepairSeconds'
    | 'fastRepair'
    | 'tyresChanged'
    | 'fuelSeconds'
    | 'stationarySeconds'
    | 'fuelAddedLitres'
  >
) {
  if (
    sample.repairSeconds > 0 ||
    (sample.optionalRepairSeconds ?? 0) > 0 ||
    sample.fastRepair
  )
    return 'repair';
  if (sample.tyresChanged) return 'tyres requested';
  if (
    sample.stationarySeconds === undefined ||
    !sample.fuelSeconds ||
    sample.fuelSeconds <= 0 ||
    sample.fuelAddedLitres <= MIN_FUELLING_LITRES
  )
    return 'no measured fuel flow';
  const residual = sample.stationarySeconds - sample.fuelSeconds;
  // Allow up to twice the normal stop/release delay.
  return residual < 0 || residual > 2 * DEFAULT_STOP_OVERHEAD_SECONDS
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
  overheadSeconds: number,
  baseTyreSeconds: number
) => {
  const tyreSecondsOf = (sample: PitServiceSample) => {
    const working =
      sample.stationarySeconds !== undefined
        ? Math.min(
            sample.stationarySeconds - overheadSeconds,
            sample.serviceSeconds
          )
        : sample.serviceSeconds;
    const fuel = sample.fuelSeconds ?? 0;
    const seconds =
      sequencing === 'fuelThenTyres'
        ? working - fuel
        : working > fuel + 1
          ? working
          : null;
    return seconds !== null && seconds > 0 && seconds <= baseTyreSeconds * 3
      ? seconds
      : null;
  };
  return median(
    recent(
      samples.filter(
        (sample) =>
          sample.tyresChanged === ALL_TYRES &&
          !sample.fastRepair &&
          sample.repairSeconds === 0 &&
          !sample.optionalRepairSeconds &&
          (sample.fuelSeconds !== null ||
            sample.fuelAddedLitres <= MIN_FUELLING_LITRES) &&
          tyreSecondsOf(sample) !== null
      )
    ).map((sample) => tyreSecondsOf(sample) as number)
  );
};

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
  } else if (input.catalogue?.tenLitreSeconds) {
    rule.fuelLitresPerSecond = 10 / input.catalogue.tenLitreSeconds;
    fuelRateSource =
      input.catalogue.fuelBaselineSpread === undefined
        ? 'consensus'
        : 'baseline';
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
  } else if (input.catalogue?.overheadSeconds !== undefined) {
    rule.overheadSeconds = input.catalogue.overheadSeconds;
    overheadSource = 'consensus';
  }
  if (override?.overheadSeconds !== undefined) {
    rule.overheadSeconds = override.overheadSeconds;
    overheadSource = 'override';
  }
  if (override?.sequencing !== undefined) rule.sequencing = override.sequencing;

  const ownTyres = learnedTyreSeconds(
    own,
    rule.sequencing,
    rule.overheadSeconds,
    rule.fourTyreSeconds
  );
  const classTyres =
    ownTyres === null
      ? learnedTyreSeconds(
          sameClass,
          rule.sequencing,
          rule.overheadSeconds,
          rule.fourTyreSeconds
        )
      : null;
  if (ownTyres !== null) {
    rule.fourTyreSeconds = ownTyres;
    tyreSource = 'learnedCar';
  } else if (classTyres !== null) {
    rule.fourTyreSeconds = classTyres;
    tyreSource = 'learnedClass';
  } else if (
    input.catalogue?.fourTyreStopSeconds &&
    input.catalogue.fourTyreStopSeconds > rule.overheadSeconds
  ) {
    rule.fourTyreSeconds =
      input.catalogue.fourTyreStopSeconds - rule.overheadSeconds;
    tyreSource =
      input.catalogue.tyreBaselineSpread === undefined
        ? 'consensus'
        : 'baseline';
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
    fuelBaselineSpread:
      fuelRateSource === 'baseline'
        ? input.catalogue?.fuelBaselineSpread
        : undefined,
    tyreBaselineSpread:
      tyreSource === 'baseline'
        ? input.catalogue?.tyreBaselineSpread
        : undefined,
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

const fuelSecondsFor = (rule: PitServiceRule, litres: number) =>
  litres > 0 && rule.fuelLitresPerSecond > 0
    ? litres / rule.fuelLitresPerSecond
    : 0;

const tyreSecondsFor = (rule: PitServiceRule, tyres: number) => {
  if (tyres <= 0) return 0;
  const full = rule.fourTyreSeconds;
  if (tyres >= 4) return full;
  // Sequential service measured 23 s for a pair and 40 s for a set.
  // Model a shared setup (6 of 40 s), scaling with the car's full set.
  const setup = rule.sequencing === 'fuelThenTyres' ? full * 0.15 : 0;
  return setup + (full - setup) * (tyres / 4);
};

const combineWork = (rule: PitServiceRule, fuel: number, tyres: number) =>
  rule.sequencing === 'simultaneous' ? Math.max(fuel, tyres) : fuel + tyres;

/**
 * Time stopped in the box: the fixed overhead plus the work. Repairs run
 * alongside the rest of the service.
 */
export const serviceSeconds = (
  rule: PitServiceRule,
  request: ServiceRequest
): number => {
  if (!requestsService(request)) return 0;
  const work = combineWork(
    rule,
    fuelSecondsFor(rule, request.fuelLitres),
    tyreSecondsFor(rule, request.tyres)
  );
  return rule.overheadSeconds + Math.max(work, request.repairSeconds);
};

/** The longest a stop can reasonably take: a full tank and four tyres. */
export const longestStopSeconds = (rule: PitServiceRule, tankLitres: number) =>
  Math.max(
    MAX_LANE_SAMPLE_STATIONARY_SECONDS,
    1.25 *
      serviceSeconds(rule, {
        fuelLitres: tankLitres,
        tyres: 4,
        repairSeconds: 0,
      })
  );

const workSpread = (
  resolved: ResolvedServiceRule,
  fuelLitres: number,
  hasTyres: boolean
) =>
  Math.max(
    fuelLitres > 0
      ? resolved.fuelBaselineSpread === undefined
        ? SPREAD_SECONDS[resolved.fuelRateSource]
        : (resolved.fuelBaselineSpread * fuelLitres) / 10
      : 0,
    hasTyres
      ? (resolved.tyreBaselineSpread ?? SPREAD_SECONDS[resolved.tyreSource])
      : 0
  );

const serviceSource = (
  resolved: ResolvedServiceRule,
  request: ServiceRequest
) =>
  request.fuelLitres > 0 || request.tyres <= 0
    ? resolved.fuelRateSource
    : resolved.tyreSource;

export const serviceEstimate = (
  resolved: ResolvedServiceRule,
  request: ServiceRequest
): Estimate => {
  const seconds = serviceSeconds(resolved.rule, request);
  const overheadSpread = !requestsService(request)
    ? 0
    : resolved.overheadSource === 'generic'
      ? DEFAULT_OVERHEAD_SPREAD_SECONDS
      : LEARNED_OVERHEAD_SPREAD_SECONDS;
  const spread =
    workSpread(resolved, request.fuelLitres, request.tyres > 0) +
    overheadSpread;
  return {
    seconds,
    nearSeconds: Math.max(0, seconds - spread),
    farSeconds: seconds + spread,
    source: serviceSource(resolved, request),
  };
};

export interface LiveService {
  /** Time stopped in the box so far. */
  stationarySeconds: number;
  /** Service is running (`PitstopActive`). */
  active: boolean;
  /** Service has finished. */
  done: boolean;
  /** The car has left the box. */
  exited: boolean;
  /** From the current menu flags, which clear as each item completes. */
  request: ServiceRequest;
  fuelAddedLitres: number;
  /** 0 when a fast repair is being used. */
  repairLeftSeconds: number;
  /** 0 when a fast repair is being used. */
  optRepairLeftSeconds: number;
  /** From `advanceTyres`. */
  tyresLeftSeconds: number;
}

export interface TyreClock {
  count: number;
  leftSeconds: number;
  /** Time stopped when last advanced. */
  at: number;
}

export const newTyreClock = (): TyreClock => ({
  count: 0,
  leftSeconds: 0,
  at: 0,
});

/**
 * iRacing does not report tyre progress, so the time left is counted down
 * while tyres can be worked on, and topped up when more are requested.
 */
export const advanceTyres = (
  clock: TyreClock,
  rule: PitServiceRule,
  live: Pick<
    LiveService,
    'active' | 'request' | 'fuelAddedLitres' | 'stationarySeconds'
  >
): number => {
  const elapsed = live.stationarySeconds - clock.at;
  clock.at = live.stationarySeconds;
  if (!live.active) {
    clock.count = 0;
    clock.leftSeconds = 0;
    return 0;
  }
  const { fuelLitres, tyres } = live.request;
  const waiting =
    rule.sequencing === 'fuelThenTyres' && fuelLitres > live.fuelAddedLitres;
  if (!waiting) clock.leftSeconds = Math.max(0, clock.leftSeconds - elapsed);
  // Flags can clear several seconds before the work finishes. Accept new
  // requests but keep counting down work already started until service ends.
  if (tyres > clock.count) {
    clock.leftSeconds +=
      tyreSecondsFor(rule, tyres) - tyreSecondsFor(rule, clock.count);
    clock.count = tyres;
  }
  return clock.leftSeconds;
};

/** Total time stopped for the stop in progress, not the time left. */
export const liveServiceEstimate = (
  resolved: ResolvedServiceRule,
  live: LiveService
): Estimate & { leaveNowSeconds?: number } => {
  const { rule } = resolved;
  const { request, stationarySeconds, repairLeftSeconds } = live;

  if (live.done || live.exited) {
    return {
      seconds: stationarySeconds,
      nearSeconds: stationarySeconds,
      farSeconds: stationarySeconds,
      source: serviceSource(resolved, request),
    };
  }
  const hold = Math.min(1, rule.overheadSeconds);
  if (!live.active) {
    const estimate = serviceEstimate(resolved, request);
    // Waiting longer than the overhead allows for pushes everything back.
    const late = requestsService(request)
      ? Math.max(0, stationarySeconds + hold - rule.overheadSeconds)
      : 0;
    return {
      seconds: Math.max(stationarySeconds, estimate.seconds + late),
      nearSeconds: Math.max(stationarySeconds, estimate.nearSeconds + late),
      farSeconds: Math.max(stationarySeconds, estimate.farSeconds + late),
      source: estimate.source,
    };
  }

  const remainingLitres = Math.max(
    0,
    request.fuelLitres - live.fuelAddedLitres
  );
  const fuel = fuelSecondsFor(rule, remainingLitres);
  const work = combineWork(rule, fuel, live.tyresLeftSeconds);
  const spread = Math.min(
    work,
    workSpread(
      resolved,
      remainingLitres,
      request.tyres > 0 || live.tyresLeftSeconds > 0
    )
  );
  const base = Math.max(stationarySeconds + hold, rule.overheadSeconds);
  const repairs = Math.max(0, repairLeftSeconds, live.optRepairLeftSeconds);
  return {
    seconds: base + Math.max(work, repairs),
    leaveNowSeconds:
      work === 0 && repairLeftSeconds <= 0 && live.optRepairLeftSeconds > 0
        ? base
        : undefined,
    // The driver can leave without the optional repairs.
    nearSeconds: base + Math.max(work - spread, repairLeftSeconds),
    farSeconds: base + Math.max(work + spread, repairs),
    source: serviceSource(resolved, request),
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

/**
 * Estimate a rival's remaining split from the previous green traversal.
 * Reject a different stint, large disruptions and sub-second timing noise.
 * When a personal lap is available, require agreement and use the smaller
 * correction. Without one, don't extrapolate a delay in traffic.
 */
export const rejoinSplitSeconds = (
  expected: number,
  pace: number,
  rolling: number,
  elapsed: number,
  best: number | null
): number | null => {
  if (Math.abs(rolling - pace) > pace * 0.04) return null;
  const prior = rolling - elapsed;
  const difference = expected - prior;
  if (Math.abs(difference) > expected * 0.1 || Math.abs(difference) < 0.4)
    return null;
  if (best === null)
    return difference > 0 ? prior * Math.min(1, pace / rolling) : null;
  if (
    (expected - best) * difference <= 0 ||
    Math.abs(best - prior) > prior * 0.1
  )
    return null;
  return difference > 0 ? Math.max(best, prior) : Math.min(best, prior);
};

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
  /** A recent green traversal of the section leading to the timing point. */
  segmentSeconds?: (
    carIdx: number,
    end: number,
    expected: number,
    pace: number
  ) => number | null;
  include: (carIdx: number) => boolean;
  /** Remaining pit loss for a known stop, null for cars we cannot place. */
  pitLossSeconds?: (carIdx: number) => number | null;
  /** A rival can affect race position before it can be named as traffic. */
  pitNeighbour?: (carIdx: number) => boolean;
  /** Only supplied during a stop, while the forecast still has a loss range. */
  previous?: Traffic;
  tieSeconds?: number;
  /** Caller-owned scratch space. Keep the last forecast at entry until exit. */
  entryGaps?: Float64Array;
  /** Same-class runners expected to pass during this stop, by car index. */
  projectedPasses?: Uint8Array;
  inStop?: boolean;
}

export interface Traffic extends PitRejoinNeighbours {
  position?: PitRejoinPosition;
  classTraffic?: PitRejoinNeighbours;
}

// A projected pass inside the uncertainty band is a tie. Keep the previous
// side with a zero gap until the pass is clear, or the forecast converges.
const aheadOfPlayer = (
  carIdx: number,
  gap: number,
  previous: PitRejoinNeighbours | undefined,
  tieSeconds: number,
  entryGap?: number
) => {
  if (Math.abs(gap) < tieSeconds) {
    if (previous?.ahead === carIdx) return true;
    if (previous?.behind === carIdx) return false;
    // A third car in the same pack may cross the player before either
    // immediate neighbour. Keep its side too while the call is uncertain.
    if (entryGap !== undefined && Number.isFinite(entryGap))
      return entryGap > 0;
  }
  return gap > 0;
};

const considerNeighbour = (
  pair: PitRejoinNeighbours,
  carIdx: number,
  gap: number,
  ahead: boolean,
  previous?: PitRejoinNeighbours,
  tolerance = 0
) => {
  const side = ahead ? 'ahead' : 'behind';
  const key = ahead ? 'aheadGap' : 'behindGap';
  const distance = Math.max(0, ahead ? gap : -gap);
  const current = pair[key];
  if (current !== null) {
    // During a stop, prefer the same neighbour when the difference
    // is smaller than our timing uncertainty or the display precision.
    if (
      previous &&
      (Math.abs(current - distance) < tolerance ||
        Math.round(current * 10) === Math.round(distance * 10))
    ) {
      if (previous[side] === pair[side]) return;
      if (previous[side] !== carIdx && distance >= current) return;
    } else if (distance >= current) return;
  }
  pair[side] = carIdx;
  pair[key] = distance;
};

/**
 * The cars just ahead of and behind the player when it rejoins. Each car
 * moves at its own pace until then, so a faster class pulls away and a
 * slower one is caught. Gaps are in seconds on the player's reference lap.
 */
export const projectTraffic = (input: TrafficInput): Traffic => {
  input.projectedPasses?.fill(0);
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
  const tieSeconds = input.tieSeconds ?? 0;
  const previous = tieSeconds > 0 ? input.previous : undefined;
  const entryGaps = input.entryGaps;
  if (entryGaps && !input.inStop) entryGaps.fill(NaN);
  const arrival = stopSeconds + (driveSeconds * playerLapSeconds) / lap;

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
  // Keep the nearest live runners separately. Pairwise tie-breaking can
  // otherwise give a different winner depending on SDK car index order.
  let liveAhead = Infinity;
  let liveBehind = -Infinity;
  let aheadIdx = -1;
  let behindIdx = -1;
  let aheadForecast = NaN;
  let behindForecast = NaN;
  let aheadCurrent = NaN;
  let behindCurrent = NaN;
  for (let carIdx = 0; carIdx < carPcts.length; carIdx++) {
    const carPct = carPcts[carIdx];
    if (!(carPct >= 0 && carPct <= 1) || carIdx === race?.playerIdx) continue;
    const running = include(carIdx);
    const pitLoss = running ? null : input.pitLossSeconds?.(carIdx);
    const moving = running || pitLoss != null;
    const neighbour =
      running || (moving && (input.pitNeighbour?.(carIdx) ?? true));
    const carClass = position ? race?.classOf(carIdx) : undefined;
    if (!moving && carClass === undefined) continue;
    const own = moving ? carLapSeconds(carIdx) : 0;
    const pace = own > 0 ? own : playerLapSeconds;
    const carTime = reference
      ? (timeAtPct(reference, carPct) ?? carPct * lap)
      : carPct * lap;
    const paceChange = driveSeconds * (playerLapSeconds / pace - 1);
    // A car still stationary when we arrive cannot travel backwards.
    const delay = pitLoss == null ? 0 : Math.min(pitLoss, arrival);
    const completed = race?.completed[carIdx] ?? -1;
    let closeRaceOrder: boolean | undefined;
    let correction = 0;
    if (position && carClass !== undefined && completed >= 0) {
      const current = (completed - playerLap) * lap + carTime - playerTime;
      // Hold the current order for unseen entries and parked cars.
      const baseline = moving
        ? current + paceChange + ((stopSeconds - delay) * lap) / pace
        : current;
      const sameClass = carClass === playerClass;
      const entryGap =
        input.inStop && running && sameClass ? entryGaps?.[carIdx] : undefined;
      if (running && sameClass && exitPct !== null) {
        if (!input.inStop) {
          // Only refine cars arriving near us on this lap. A whole-lap
          // pace ratio can misplace a rival through a slow technical sector.
          if (
            input.segmentSeconds &&
            arrival < pace &&
            Math.abs(baseline) < CLOSE_TRAFFIC_SECONDS
          ) {
            const expected = arrival - (baseline * pace) / lap;
            if (expected > 0 && expected < pace) {
              const segment = input.segmentSeconds(
                carIdx,
                exitPct,
                expected,
                pace
              );
              if (segment !== null)
                correction = ((expected - segment) * lap) / pace;
            }
          }
          if (entryGaps) entryGaps[carIdx] = baseline + correction;
        } else if (
          entryGap !== undefined &&
          Math.abs(entryGap) < CLOSE_TRAFFIC_SECONDS &&
          Math.abs(entryGap - baseline) < CLOSE_TRAFFIC_SECONDS &&
          tieSeconds > 0
        ) {
          // Retain some of the entry split while the live order is close.
          // Large changes (e.g. extra service) take effect immediately.
          correction = Math.max(
            -tieSeconds,
            Math.min(tieSeconds, (entryGap - baseline) / 2)
          );
        }
      }
      const projected = baseline + correction;
      const prior = sameClass ? previous?.classTraffic : previous;
      const ahead = moving
        ? aheadOfPlayer(carIdx, projected, prior, tieSeconds, entryGap)
        : current > 0;
      if (
        input.projectedPasses &&
        running &&
        sameClass &&
        current <= 0 &&
        ahead
      )
        input.projectedPasses[carIdx] = 1;
      // A class neighbour need not also be the closest car on track. When
      // they're on our lap, keep both views on the same side of a close call.
      if (previous && Math.abs(projected) < tieSeconds) closeRaceOrder = ahead;
      // Class rivals are ranked by absolute progress. A leader catching
      // the last car to lap it is still ahead in the race.
      if (neighbour && carClass === playerClass && result.classTraffic) {
        const pair = result.classTraffic;
        considerNeighbour(
          pair,
          carIdx,
          projected,
          ahead,
          prior,
          tieSeconds / 2
        );
        if (ahead && pair.ahead === carIdx)
          aheadCurrent = running ? current : NaN;
        if (!ahead && pair.behind === carIdx)
          behindCurrent = running ? current : NaN;
        if (running && ahead && current > 0 && current < liveAhead) {
          liveAhead = current;
          aheadIdx = carIdx;
          aheadForecast = projected;
        }
        if (running && !ahead && current < 0 && current > liveBehind) {
          liveBehind = current;
          behindIdx = carIdx;
          behindForecast = -projected;
        }
      }
      if (current > 0) {
        position.overallBefore++;
        if (carClass === playerClass) position.classBefore++;
      }
      if (ahead) {
        position.overallAfter++;
        if (carClass === playerClass) position.classAfter++;
      }
    }
    if (!neighbour) continue;
    let gap =
      carTime -
      ghostTime +
      paceChange +
      correction +
      stopSeconds * (lap / pace - 1) -
      (delay * lap) / pace;
    gap = ((((gap + lap / 2) % lap) + lap) % lap) - lap / 2;
    const ahead =
      closeRaceOrder ?? aheadOfPlayer(carIdx, gap, previous, tieSeconds);
    considerNeighbour(
      result,
      carIdx,
      gap,
      ahead,
      previous,
      position ? tieSeconds / 2 : 0
    );
    if (!position && result.classTraffic && input.sameClass?.(carIdx)) {
      const prior = previous?.classTraffic;
      considerNeighbour(
        result.classTraffic,
        carIdx,
        gap,
        aheadOfPlayer(carIdx, gap, prior, tieSeconds),
        prior
      );
    }
  }
  // Lap pace alone is weak evidence for a pass within a nose-to-tail
  // pack. Keep the live order only for a marginal swap well away from
  // the player. Never change a pass involving the player or a pitting car.
  const pair = result.classTraffic;
  if (pair && stopSeconds > 0) {
    if (
      pair.aheadGap !== null &&
      pair.aheadGap > CLOSE_TRAFFIC_SECONDS &&
      aheadCurrent > 0 &&
      Math.abs(aheadCurrent - liveAhead) < PACK_GAP_SECONDS &&
      Math.abs(aheadForecast - pair.aheadGap) < PACK_GAP_SECONDS
    ) {
      pair.ahead = aheadIdx;
      pair.aheadGap = aheadForecast;
    }
    if (
      pair.behindGap !== null &&
      pair.behindGap > CLOSE_TRAFFIC_SECONDS &&
      behindCurrent < 0 &&
      Math.abs(behindCurrent - liveBehind) < PACK_GAP_SECONDS &&
      Math.abs(behindForecast - pair.behindGap) < PACK_GAP_SECONDS
    ) {
      pair.behind = behindIdx;
      pair.behindGap = behindForecast;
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
