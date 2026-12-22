import type {
  PitServiceProfile,
  PitStopRecord,
  PitTyreChange,
} from '@irdashies/types';
import type { Translate } from '@irdashies/i18n';

/** Measured stall time runs a little over the crew's service time. */
const TOLERANCE_SECONDS = 2;
/** Litres either side of the expected fill that still count as a match. */
const CONFIDENT_LITRES = 5;
const TYRE_CHANGES: PitTyreChange[] = ['front', 'rear', 'left', 'right', 'all'];

const TYRES_ONLY: Record<PitTyreChange, string> = {
  front: 'service.frontTyresOnly',
  rear: 'service.rearTyresOnly',
  left: 'service.leftTyresOnly',
  right: 'service.rightTyresOnly',
  all: 'service.allTyresOnly',
};

const FUEL_AND_TYRES: Record<PitTyreChange, string> = {
  front: 'service.fuelAndFrontTyres',
  rear: 'service.fuelAndRearTyres',
  left: 'service.fuelAndLeftTyres',
  right: 'service.fuelAndRightTyres',
  all: 'service.fuelAndAllTyres',
};

/** A service in words, kept as keys of `widgets/gantry` until it is drawn. */
export interface PitServiceLabel {
  key: string;
  litres?: number;
  /** The rest of the stop, for a label that goes before it. */
  service?: PitServiceLabel;
}

export const pitServiceText = (
  { key, litres, service }: PitServiceLabel,
  t: Translate
): string => t(key, { litres, service: service && pitServiceText(service, t) });

export type PitServiceKind =
  | 'service'
  | 'drive-through'
  | 'no-service'
  | 'driver-change'
  | 'tow'
  | 'unknown';

export interface PitServiceOption {
  /** Null for no tyres. */
  tyres: PitTyreChange | null;
  /** Litres added. */
  fuel: number;
  label: PitServiceLabel;
}

export interface PitServiceEstimate {
  kind: PitServiceKind;
  label: PitServiceLabel;
  /** The service read from the stop; null when there is no estimate. */
  best: PitServiceOption | null;
  /** Other services that fit the same stall time. */
  alternatives: PitServiceOption[];
  confident: boolean;
}

export interface PitServiceInput {
  stop: Pick<PitStopRecord, 'kind' | 'stallTime' | 'fastRepairs'>;
  /** Stall time including any visit still in progress. */
  stallSeconds: number;
  driverChanged: boolean;
  /** Laps since the car's previous stop; 0 when not known. */
  stintLaps: number;
  profile: PitServiceProfile | undefined;
}

const describe = (
  tyres: PitTyreChange | null,
  fuel: number
): PitServiceLabel => {
  const litres = Math.round(fuel);
  if (litres <= 0)
    return { key: tyres === null ? 'service.none' : TYRES_ONLY[tyres] };
  return {
    key: tyres === null ? 'service.fuel' : FUEL_AND_TYRES[tyres],
    litres,
  };
};

const only = (kind: PitServiceKind, key: string): PitServiceEstimate => ({
  kind,
  label: { key },
  best: null,
  alternatives: [],
  confident: true,
});

/**
 * Services that take as long as the stall time: fuel and tyres are done one
 * after the other, so each tyre change leaves the rest of the stop for fuel.
 */
export const pitServiceOptions = (
  serviceSeconds: number,
  profile: PitServiceProfile
): PitServiceOption[] => {
  const options: PitServiceOption[] = [];
  const tank = profile.tankLitres > 0 ? profile.tankLitres : Infinity;
  const tryOption = (tyres: PitTyreChange | null, tyreSeconds: number) => {
    const fuelSeconds = serviceSeconds - tyreSeconds;
    if (fuelSeconds < -TOLERANCE_SECONDS) return;
    // Within the tolerance of the tyre time alone: no fuel was added.
    const fuel =
      fuelSeconds <= TOLERANCE_SECONDS ? 0 : fuelSeconds * profile.fuelRate;
    if (fuel > tank + CONFIDENT_LITRES) return;
    options.push({ tyres, fuel, label: describe(tyres, fuel) });
  };
  tryOption(null, 0);
  for (const tyres of TYRE_CHANGES) {
    const seconds = profile.tyres[tyres];
    if (seconds > 0) tryOption(tyres, seconds);
  }
  return options;
};

/** Reads what a stop most likely included from its stall time. */
export const estimatePitService = ({
  stop,
  stallSeconds,
  driverChanged,
  stintLaps,
  profile,
}: PitServiceInput): PitServiceEstimate => {
  if (stop.kind === 'tow') return only('tow', 'service.towed');
  if (stop.stallTime === null)
    return only('drive-through', 'service.driveThrough');
  if (stallSeconds < 3 && !driverChanged)
    return only('no-service', 'service.stopNoService');
  if (!profile) {
    return {
      ...only(
        'unknown',
        driverChanged ? 'service.driverChange' : 'service.unknown'
      ),
      confident: false,
    };
  }

  // A swap runs alongside the service, so a stop no longer than the swap
  // hides whatever service it included.
  if (
    driverChanged &&
    stallSeconds <= profile.driverChangeSeconds + TOLERANCE_SECONDS
  ) {
    return {
      kind: 'driver-change',
      label: { key: 'service.driverChange' },
      best: null,
      alternatives: [],
      confident: false,
    };
  }

  const options = pitServiceOptions(stallSeconds, profile);
  if (options.length === 0) {
    return {
      ...only('unknown', 'service.repairsOrLongStop'),
      confident: false,
    };
  }

  const expected =
    profile.fuelPerLap > 0 && stintLaps > 0
      ? Math.min(
          stintLaps * profile.fuelPerLap,
          profile.tankLitres > 0 ? profile.tankLitres : Infinity
        )
      : null;
  const ranked =
    expected === null
      ? options
      : [...options].sort(
          (a, b) => Math.abs(a.fuel - expected) - Math.abs(b.fuel - expected)
        );
  const [best, ...alternatives] = ranked;
  const confident =
    expected !== null &&
    stop.fastRepairs === 0 &&
    Math.abs(best.fuel - expected) <= CONFIDENT_LITRES &&
    (alternatives.length === 0 ||
      Math.abs(alternatives[0].fuel - expected) -
        Math.abs(best.fuel - expected) >=
        CONFIDENT_LITRES);

  const label = driverChanged
    ? { key: 'service.withDriverChange', service: best.label }
    : best.label;
  return {
    kind: 'service',
    label:
      stop.fastRepairs > 0
        ? { key: 'service.withFastRepair', service: label }
        : label,
    best,
    alternatives,
    confident,
  };
};
