import type {
  Session,
  SessionResults,
  Driver,
  LmuTrackMap,
} from '@irdashies/types';

import {
  classColourForRank,
  LMU_CLASS_COLOURS,
  LMU_MANUFACTURERS,
} from '@irdashies/types';
import { isLmuAiEntry, lmuPlayerSlot } from './aiControl';
import { fnv1a32 } from './hash';
import { compareLmuOrder, lmuOrderingKey } from './classPosition';
import type { LmuDriverRating, LmuRestSession } from '@irdashies/types';
import { lapTimeOrAbsent } from './sentinels';
import { lmuCarNumber, lmuCarNumberRaw, lmuTeamName } from './entryName';
import { lmuDriverTires } from './tireCompound';
import { lmuSessionUniqueId, type LmuSessionIdentity } from './sessionIdentity';
import { lmuShiftPointRpm } from './shiftPoints';
import { lmuNationalityFor } from './nationalityWatch';

/**
 * LMU's pit and rolling-start speed limit, km/h.
 *
 * Fixed at 60 across every circuit. Unlike titles where the limit varies by
 * track there is nothing to detect and nothing to look up, so this replaces an
 * estimate measured off the car's own limited speed -- which had no better
 * source available, but could only ever converge on the number written here,
 * and read wrongly until it did.
 */
export const LMU_PIT_SPEED_LIMIT_KPH = 60;

export const lmuGripRubber = (grip: number): string => {
  if (grip === 0) return 'green';
  if (grip === 1) return 'low';
  if (grip === 2) return 'medium';
  if (grip === 3) return 'heavy';
  if (grip === 4) return 'saturated';
  return '';
};

type Raw = import('./native').LmuRawSession;

/**
 * The fallback when an entry's name carries no number.
 *
 * The real number is embedded in `vehicleName` -- see carNumber.ts -- and this
 * is only for a name in a shape that parse does not recognise, such as an AI
 * entry named after its car alone. The slot index is not a car number and
 * changes with join order, so it is a last resort rather than the default it
 * used to be.
 */
const DEFAULT_CAR_NUMBER = (carIdx: number) => String(carIdx + 1);

const carNumberRaw = (
  sessionNumber: string | undefined,
  vehicleName: string | undefined
): number | undefined =>
  sessionNumber
    ? /^\d+$/.test(sessionNumber)
      ? Number(sessionNumber)
      : undefined
    : lmuCarNumberRaw(vehicleName);
const LMU_TRACK_ID_OFFSET = 1_000_000;
const DEFAULT_MAX_RPM = 8500;

/**
 * Shift-light thresholds for the player's car.
 *
 * `shiftRpm` is the car's known shift point (see shiftPoints.ts). Without one
 * the shift point is guessed at 95% of the rev limit. The first light keeps
 * the guess's 4%-of-limit lead on the shift point, and the last light never
 * falls below it, so the band stays in order around a known shift point.
 *
 * `redline` is DriverCarRedLine. A known shift point is capped at the rev
 * limit LMU reports, since the engine cannot reach past it. Until LMU reports
 * one, the placeholder is raised to the shift point instead: the widget clamps
 * RPM to the redline, so a shift point above it could never be reached, and a
 * custom shift point copied from it in that window would keep the fault.
 */
export function deriveLmuShiftLightRpm(
  engineMaxRpm?: number,
  shiftRpm?: number
) {
  const reportedMaxRpm =
    engineMaxRpm !== undefined &&
    Number.isFinite(engineMaxRpm) &&
    engineMaxRpm > 0
      ? engineMaxRpm
      : undefined;
  const maxRpm =
    reportedMaxRpm ?? Math.max(DEFAULT_MAX_RPM, shiftRpm ?? DEFAULT_MAX_RPM);
  const shift =
    shiftRpm !== undefined
      ? Math.min(shiftRpm, maxRpm)
      : Math.round(maxRpm * 0.95);
  const last = Math.max(Math.round(maxRpm * 0.97), shift);
  return {
    redline: maxRpm,
    first: Math.min(
      Math.round(maxRpm * 0.91),
      shift - Math.round(maxRpm * 0.04)
    ),
    shift,
    last,
    blink: last,
  };
}

export function resolveLmuTrackId(trackName: string): number {
  return LMU_TRACK_ID_OFFSET + fnv1a32(trackName.trim().toLowerCase());
}

export function resolveLmuCarId(vehicleModel: string): number {
  return (
    LMU_MANUFACTURERS.find(({ pattern }) => pattern.test(vehicleModel))?.id ?? 0
  );
}

/**
 * LMU's car classes, fastest first.
 *
 * Static knowledge, because the shared memory carries no class ordering. The
 * per-car class id the addon hands out is first-encounter order -- whichever
 * class appears first in the scoring array gets 0 -- so it says nothing about
 * speed, and mEstimatedLapTime is a live estimate of the lap being driven, so
 * it moves with traffic and fuel and would reshuffle the colours mid-session.
 *
 * Rank drives both the class colour and the relative speed the faster-car
 * warning compares, so the two can never disagree about which class is quicker.
 */
const LMU_CLASSES_FASTEST_FIRST = [
  'Hypercar',
  'LMP2',
  'LMP3',
  'Innovative',
  'LMGT3',
  'LMGTE',
] as const;

/** Upper-cased and stripped of punctuation, so "LM GT3" and "LMGT3" match. */
const normaliseClassName = (name: string) =>
  name.toUpperCase().replace(/[^A-Z0-9]/g, '');

type LmuClass = (typeof LMU_CLASSES_FASTEST_FIRST)[number];

const LMU_CLASS_SHORT_NAMES: Partial<Record<LmuClass, string>> = {
  Innovative: 'IC',
};

/**
 * Normalised spellings that each canonical class answers to.
 *
 * Also accepts the name without its "LM" prefix: the same class is written
 * both ways ("GT3" and "LMGT3"), and this repo's own fixtures use the short
 * form. Only the prefix is optional -- nothing here guesses a class.
 */
const LMU_CLASS_KEYS: readonly (readonly [string, LmuClass])[] =
  LMU_CLASSES_FASTEST_FIRST.flatMap((name) => {
    const key = normaliseClassName(name);
    const short = key.startsWith('LM') ? key.slice(2) : undefined;
    const display = LMU_CLASS_SHORT_NAMES[name];
    return [key, short, display && normaliseClassName(display)]
      .filter((candidate): candidate is string => Boolean(candidate))
      .map((candidate) => [candidate, name] as const);
  });

/**
 * The canonical class a name refers to, or undefined when it is not one this
 * build knows.
 *
 * LMU's spelling differs from the canonical name in both directions, so this
 * matches on a prefix either way round:
 *
 * - Longer than the class. It qualifies names with the championship they
 *   belong to -- "LMP2_ELMS", not "LMP2". The longest matching key wins, so a
 *   suffixed name cannot be captured by a shorter class whose name happens to
 *   start the same way.
 * - Shorter than the class. It abbreviates -- "Hyper", not "Hypercar". Here
 *   the name has to pick out exactly one class to be usable: "LMGT" prefixes
 *   both LMGT3 and LMGTE, and guessing between them would be worse than
 *   admitting the name is not one this build knows.
 *
 * Neither direction is cosmetic. An unmatched class takes no rank and no
 * colour, which is why LMP2 cars showed no class colour under their number
 * while LMP3 -- reported unqualified -- did, and why Hypercar showed none
 * either.
 */
const lmuCanonicalClass = (
  className: string | undefined
): LmuClass | undefined => {
  if (className === undefined) return undefined;
  const key = normaliseClassName(className);
  if (key.length === 0) return undefined;

  // A name at least as long as the class it names: take the longest match.
  let match: LmuClass | undefined;
  let matchedLength = 0;
  for (const [candidate, name] of LMU_CLASS_KEYS) {
    if (key.startsWith(candidate) && candidate.length > matchedLength) {
      match = name;
      matchedLength = candidate.length;
    }
  }
  if (match !== undefined) return match;

  // An abbreviation, accepted only where it names one class unambiguously.
  const abbreviated = new Set(
    LMU_CLASS_KEYS.filter(([candidate]) => candidate.startsWith(key)).map(
      ([, name]) => name
    )
  );
  return abbreviated.size === 1 ? [...abbreviated][0] : undefined;
};

const lmuClassShortName = (className: string): string => {
  const canonical = lmuCanonicalClass(className);
  if (canonical === undefined) return className;
  return LMU_CLASS_SHORT_NAMES[canonical] ?? canonical;
};

/** Speed rank of a class, or -1 when it is not one this build knows. */
const lmuClassRank = (className: string | undefined): number => {
  const canonical = lmuCanonicalClass(className);
  return canonical === undefined
    ? -1
    : LMU_CLASSES_FASTEST_FIRST.indexOf(canonical);
};

/**
 * Whether this LMU session id is a race.
 *
 * Only a race can have a lap limit; practice and qualifying are always timed.
 * Exported so the telemetry mapper decides that the same way this does, from
 * one copy of the thresholds.
 */
export const isLmuRaceSession = (session: number): boolean => session >= 10;

export const isLmuQualifyingSession = (session: number): boolean =>
  session >= 5 && session <= 8;

/** `Private Qualify` is LMU's own; its settings are those of `Lone Qualify`. */
function sessionType(session: number, privateQualifying?: boolean): string {
  if (isLmuRaceSession(session)) return 'Race';
  if (isLmuQualifyingSession(session)) {
    return privateQualifying ? 'Private Qualify' : 'Open Qualify';
  }
  if (session >= 1) return 'Practice';
  return 'Offline Testing';
}

/**
 * Builds the iRacing-shaped Session object from an LMU session snapshot.
 * Fields with no LMU equivalent keep safe defaults so widgets degrade
 * gracefully instead of crashing on missing data.
 */

/** A usable positive quantity, or undefined. */
const positive = (value: number | undefined): number | undefined =>
  value !== undefined && Number.isFinite(value) && value > 0
    ? value
    : undefined;

/**
 * The player's fuel tank, in litres.
 *
 * One rule for every class, in order of how directly each source states the
 * tank rather than infers it:
 *
 * 1. `maxFuel`, from the pit screen's own fuelInfo. It says the tank outright.
 * 2. `fuelLevelMax`, the top step of the garage's fuel-ratio slider. The ratio
 *    is litres per percent of virtual energy, so at its top step a full energy
 *    load fills the tank exactly -- which makes the bound the tank in litres.
 * 3. `mFuelCapacity` from shared memory, when REST is not answering at all.
 *
 * This used to be a per-class table, with Hypercar and LMGT3 taking
 * `fuelRatio * 100`. That was wrong, and wrong in a way that looked verified:
 * fuelRatio is the slider's *current position*, which the driver sets, not a
 * property of the car. It equals the tank only when the slider happens to sit
 * at maximum, which it did in the session the rule was drawn from. A GT3
 * capture reads a 1.03 ratio -- 103 L -- against a tank that maxFuel,
 * fuelLevelMax and mFuelCapacity all put at 120 L.
 *
 * fuelRatio is still published. It is the conversion between the two budgets
 * an energy-limited car runs on, which is a real and useful thing; it is just
 * not a tank size.
 *
 * Returning 0 tells the fuel calculator to estimate a tank rather than
 * believe this, which is the right answer when nothing here is available.
 */
function resolveLmuFuelCapacityLtr(
  raw: Raw,
  rest: LmuRestSession | undefined
): number {
  return (
    positive(rest?.maxFuel) ??
    positive(rest?.fuelLevelMax) ??
    positive(raw.fuelCapacity) ??
    0
  );
}

/**
 * The running order, as the standings widget consumes it.
 *
 * It builds its rows from ResultsPositions, not from the per-car telemetry
 * channels, so leaving this null left every driver falling through to
 * createDriverStandings' "not yet in results" tail -- which orders by car
 * number and never changes. That was the standings sitting in car-number order
 * for a whole practice session.
 *
 * Non-race sessions list only drivers who have set a time, which is what
 * iRacing does and what the consumer already expects: a car yet to run belongs
 * in that car-number tail rather than being ranked above someone who has.
 *
 * Ordering comes from lmuOrderingKey, shared with the telemetry channels, so
 * the standings and the relative cannot disagree about who is ahead.
 */
function buildLmuResults(raw: Raw, isRace: boolean): SessionResults[] {
  const contenders = raw.drivers.filter((d) => isRace || (d.place ?? 0) > 0);

  const ordered = [...contenders].sort((a, b) =>
    compareLmuOrder(
      lmuOrderingKey(a.place),
      lmuOrderingKey(b.place),
      a.id,
      b.id
    )
  );

  const classRank = new Map<number, number>();
  return ordered.map((d, idx) => {
    const rank = (classRank.get(d.classId) ?? 0) + 1;
    classRank.set(d.classId, rank);
    return {
      Position: idx + 1,
      // Zero-based; the standings add one. See the note on the qualifying grid.
      ClassPosition: rank - 1,
      CarIdx: d.id,
      Lap: d.totalLaps,
      Time: 0,
      FastestLap: 0,
      FastestTime: lapTimeOrAbsent(d.bestLapTime),
      LastTime: lapTimeOrAbsent(d.lastLapTime),
      LapsLed: 0,
      LapsComplete: d.totalLaps,
      JokerLapsComplete: 0,
      LapsDriven: d.totalLaps,
      Incidents: 0,
      ReasonOutId: 0,
      ReasonOutStr: '',
    };
  });
}

/**
 * Combines the three sources of per-driver identity into one optional value.
 *
 * Returns undefined when none answered, so LmuRating stays absent rather
 * than present-and-empty -- the renderer branches on its presence to decide
 * whether this is an LMU driver at all.
 */
function mergeRating(
  countryCode: string | undefined,
  badge: string | undefined,
  rating: LmuDriverRating | undefined
): LmuDriverRating | undefined {
  if (!rating) return countryCode || badge ? { countryCode, badge } : undefined;
  // The service also reports a country and a badge; the sim's own answers
  // win, being first-party and present for everyone in the session.
  return {
    ...rating,
    countryCode: countryCode ?? rating.countryCode,
    badge: badge ?? rating.badge,
  };
}

export function mapLmuSession(
  raw: Raw,
  trackMap?: LmuTrackMap | null,
  /**
   * Session values from LMU's local REST API. Omitted, the LmuRest key is
   * absent rather than present and empty, so a consumer can tell "not polled"
   * from "polled and found nothing".
   */
  rest?: LmuRestSession,
  /**
   * Ratings already resolved for a driver name, from the rating service. A
   * synchronous read: the lookup itself happens off this path, and a driver
   * with no answer yet simply has no rank until a later snapshot.
   *
   * By name rather than Steam id because that is what the service is asked
   * by, and because the sim reports 0 for every id in any case.
   */
  ratingFor?: (driverName: string) => LmuDriverRating | undefined,
  /**
   * The session's identity, owned by the caller. Must be the same object the
   * telemetry mapper reads: consumers compare SubSessionID here against
   * SessionUniqueID on the frame, and a disagreement would read as a session
   * change on every other tick.
   */
  sessionIdentity?: LmuSessionIdentity,
  sectorBoundaries?: readonly number[] | null,
  /**
   * The country saved for a driver, for an online grid where LMU gives none
   * now. Never asked for an AI entry: LMU names its AI after real people.
   */
  savedNationality?: (driverName: string) => string | undefined,
  /** The player's country offline, the only one shown there. */
  ownNationality?: string
): Session {
  const trackLengthM = raw.lapDist;
  const playerDriver = raw.drivers.find((d) => d.isPlayer);
  const shiftLights = deriveLmuShiftLightRpm(
    raw.engineMaxRPM,
    lmuShiftPointRpm(
      lmuCanonicalClass(playerDriver?.className),
      playerDriver?.vehicleModel ?? playerDriver?.vehicleName
    )
  );

  // Keyed by the name the sim reports, which is the only handle
  // /rest/multiplayer/teams gives us. Online only: going offline leaves the
  // last online grid's behind, and an AI can be named after someone on it.
  const isOnline = (raw.gameMode ?? 0) !== 0;
  const nationalities = isOnline ? rest?.nationalities : undefined;
  // Badges from the same payload, keyed the same way, so the same by-name
  // lookup and the same online-only rule serve both.
  const badges = isOnline ? rest?.badges : undefined;
  // Keyed by CarIdx, from /rest/watch/standings. Absent until that endpoint
  // has answered, which is what the entry-name parse below covers.
  const teamNames = rest?.teamNames;
  // A slot's number from the session, which in online races is assigned by
  // the server (1..N) and differs from the livery number in the entry name.
  const carNumbers = rest?.carNumbers;

  // Your own slot, from the telemetry block as well as from the entry's own
  // flag: either identifies you, and in the garage the sim describes your
  // entry least like the rest of the session. See aiControl.ts.
  const ownSlot = lmuPlayerSlot(raw);
  const isAiEntry = (d: { control?: number; isPlayer?: boolean; id: number }) =>
    isLmuAiEntry({
      control: d.control,
      isPlayer: d.isPlayer || d.id === ownSlot,
    });

  const fallbackNationality = (d: Raw['drivers'][number]) => {
    if (isOnline) {
      return d.name && !isAiEntry(d) ? savedNationality?.(d.name) : undefined;
    }
    return d.isPlayer || d.id === ownSlot ? ownNationality : undefined;
  };
  const countryOf = (d: Raw['drivers'][number]) => {
    const current = lmuNationalityFor(nationalities, d.name);
    // Null is a name LMU has several of. The saved one goes by name too, so it
    // could be another driver's.
    if (current === null) return undefined;
    return current ?? fallbackNationality(d);
  };

  const drivers: Driver[] = raw.drivers.map((d) => ({
    CarIdx: d.id,
    UserName: d.name,
    AbbrevName: null,
    Initials: null,
    UserID: 0,
    TeamID: 0,
    // The team the entry is run by, from the same name the number comes from.
    // Shared memory has no team field at all: TinyPedal's LMU adapter returns
    // the whole entry name here, inherited unchanged from its rF2 adapter and
    // consumed by nothing, and LMUTraceHUB takes `fullTeamName` from
    // /rest/watch/standings with no fallback when that is unavailable. Parsing
    // the prefix is the only route that needs no endpoint.
    //
    // This was the driver's own name, which was never right. It went unnoticed
    // because the column is gated on WeekendInfo.TeamRacing, which was fixed
    // at 0 -- see there.
    // `fullTeamName` where the standings have answered, the entry name's
    // prefix otherwise. The endpoint wins because the prefix carries the
    // season: "Proton Competition 2026 #77:LM" parses as "Proton Competition
    // 2026" where the endpoint states "Proton Competition". The parse stays
    // as the fallback because it needs no endpoint and works in single player
    // and in a tape replay.
    TeamName: teamNames?.[d.id] ?? lmuTeamName(d.vehicleName) ?? '',
    CarNumber:
      carNumbers?.[d.id] ??
      lmuCarNumber(d.vehicleName) ??
      DEFAULT_CAR_NUMBER(d.id),
    CarNumberRaw: carNumberRaw(carNumbers?.[d.id], d.vehicleName) ?? d.id + 1,
    CarPath: d.vehFilename,
    CarModel: d.vehicleModel,
    CarClassID: d.classId,
    CarID: resolveLmuCarId(d.vehicleModel ?? d.vehicleName),
    CarIsPaceCar: 0,
    CarIsAI: isAiEntry(d) ? 1 : 0,
    CarIsAIControlled: isAiEntry(d),
    CarIsElectric: 0,
    CarScreenName: d.vehicleName,
    CarScreenNameShort: d.vehicleName.split(' ')[0] ?? '',
    CarCfg: 0,
    CarCfgName: null,
    CarCfgCustomPaintExt: null,
    // The canonical class, so the standings group by "LMP2" rather than the
    // championship-qualified "LMP2_ELMS" the sim reports. An unrecognised
    // class keeps whatever LMU called it -- better a name this build does not
    // know than no name at all.
    CarClassShortName: lmuClassShortName(d.className),
    // Higher is faster: the faster-car warning compares these directly, and
    // with every class at 0 it could never fire. Derived from the same rank
    // as the colour, so the two agree by construction.
    CarClassRelSpeed:
      lmuClassRank(d.className) >= 0
        ? LMU_CLASSES_FASTEST_FIRST.length - lmuClassRank(d.className)
        : 0,
    CarClassLicenseLevel: 0,
    CarClassMaxFuelPct: '',
    CarClassWeightPenalty: '',
    CarClassPowerAdjust: '',
    CarClassDryTireSetLimit: '',
    // LMU reports no class colour, so it takes the series' own livery for its
    // class. An unknown class falls back to the rank-based palette, and failing
    // that to no colour and the renderer's neutral default, rather than
    // borrowing another class's.
    CarClassColor:
      LMU_CLASS_COLOURS[lmuCanonicalClass(d.className) ?? ''] ??
      classColourForRank(lmuClassRank(d.className)),
    CarClassEstLapTime: d.estimatedLapTime,
    IRating: 0,
    LicLevel: 0,
    LicSubLevel: 0,
    LicString: 'LMU',
    LicColor: 0,
    IsSpectator: 0,
    CarDesignStr: '',
    HelmetDesignStr: '',
    SuitDesignStr: '',
    BodyType: 0,
    FaceType: 0,
    HelmetType: 0,
    CarNumberDesignStr: '',
    CarSponsor_1: 0,
    CarSponsor_2: 0,
    ClubName: '',
    ClubID: 0,
    FlairName: '',
    // iRacing's flair id, which LMU has no equivalent of. The flag comes from
    // LmuRating.countryCode instead; leaving this 0 keeps the iRacing path
    // inert rather than pointing it at an unrelated country.
    FlairID: 0,
    DivisionName: '',
    DivisionID: 0,
    CurDriverIncidentCount: 0,
    TeamIncidentCount: 0,
    // Only the country and the badge are populated here. Rank comes from the
    // rating service and is merged in by the bridge when available, so a
    // driver can carry a flag or a badge with no rating and vice versa. All
    // join on the name the sim reports, from two different sources.
    // Country, badge and rank arrive by different routes -- the sim's own
    // teams endpoint for the first two, the rating service for the rank --
    // so a driver can have any combination. Merged rather than one
    // overriding the other.
    // The rank is withheld from an AI entry; the country and the badge are
    // not. Both are the sim's own statement about the entry, while the rank
    // comes from a service that is asked by name and cannot tell an AI
    // named after a real driver from that driver -- so merging one here
    // would show a stranger's rank on an AI's row. The bridge already keeps
    // AI names out of the lookup; this is the half that also covers an
    // answer already cached for a human of the same name, which needs no
    // lookup to arrive.
    //
    // `control === 1` only: an entry whose control the sim did not report
    // stays eligible rather than silently losing its rank.
    LmuRating: mergeRating(
      countryOf(d),
      // Null is a name LMU has several of, so the badge could be another's.
      lmuNationalityFor(badges, d.name) ?? undefined,
      d.name && !isAiEntry(d) ? ratingFor?.(d.name) : undefined
    ),
  }));

  const playerIdx = playerDriver?.id ?? -1;
  const currentSessionType = sessionType(raw.session, rest?.privateQualifying);

  // Qualifying grid: qualification is LMU's quali time; class ranks computed
  // within each class so the standings fall back to a proper grid.
  const qualiSorted = [...raw.drivers]
    .filter((d) => d.qualification > 0)
    .sort((a, b) => a.qualification - b.qualification);
  const classRank = new Map<number, number>();
  const qualiResults: SessionResults[] = qualiSorted.map((d, idx) => {
    const classKey = d.classId;
    const classPos = (classRank.get(classKey) ?? 0) + 1;
    classRank.set(classKey, classPos);
    return {
      Position: idx + 1,
      // Zero-based, which is the contract iRacing sets: its own results carry
      // ClassPosition [0, 1, 0, ...] alongside Position [1, 2, 3, ...], and
      // the standings add one when they read it. Publishing a 1-based value
      // here had that increment applied to a number that already counted
      // from one, so every class began at 2.
      ClassPosition: classPos - 1,
      CarIdx: d.id,
      Lap: 0,
      Time: 0,
      FastestLap: 0,
      // createStandings prefers the telemetry frame and falls back to these
      // whenever it has no time there, so an unnormalised zero here is what
      // the standings end up rendering as "0:00.000".
      FastestTime: lapTimeOrAbsent(d.bestLapTime),
      LastTime: lapTimeOrAbsent(d.lastLapTime),
      LapsLed: 0,
      LapsComplete: d.totalLaps,
      JokerLapsComplete: 0,
      LapsDriven: d.totalLaps,
      Incidents: 0,
      ReasonOutId: 0,
      ReasonOutStr: '',
    };
  });

  return {
    WeekendInfo: {
      TrackName: raw.trackName,
      TrackID: resolveLmuTrackId(raw.trackName),
      TrackLength: `${trackLengthM} m`,
      TrackLengthOfficial: `${trackLengthM} m`,
      TrackDisplayName: raw.trackName,
      TrackDisplayShortName: raw.trackName,
      TrackConfigName: null,
      TrackCity: '',
      TrackState: 'green',
      TrackCountry: '',
      TrackAltitude: '',
      TrackLatitude: '',
      TrackLongitude: '',
      TrackNorthOffset: '',
      TrackNumTurns: 0,
      TrackPitSpeedLimit: `${LMU_PIT_SPEED_LIMIT_KPH.toFixed(2)} kph`,
      TrackPaceSpeed: '0',
      TrackNumPitStalls: 0,
      TrackType: '',
      TrackDirection: '',
      TrackWeatherType: 'Realistic',
      TrackSkies: raw.cloudCoverage > 50 ? 'Cloudy' : 'Clear',
      TrackSurfaceTemp: '',
      TrackAirTemp: '',
      TrackAirPressure: '',
      TrackAirDensity: '',
      // Unknown, like its neighbours: LMU's wind vector is always zero.
      TrackWindVel: '',
      TrackWindDir: '',
      TrackRelativeHumidity: '',
      TrackFogLevel: '',
      TrackPrecipitation: raw.raining > 0 ? 'Rain' : 'Dry',
      TrackCleanup: 0,
      TrackDynamicTrack: 0,
      TrackVersion: `0.0.${raw.gameVersion}`,
      SeriesID: 0,
      SeasonID: 0,
      // The session type, which is what LMU calls a session.
      SessionID: raw.session,
      // Not the type. Everything that decides a session has changed compares
      // this, and publishing the type here meant every practice session in
      // existence shared one id -- so changing track left the standings on the
      // previous grid. See sessionIdentity.ts.
      SubSessionID: sessionIdentity?.current() ?? lmuSessionUniqueId(raw),
      LeagueID: 0,
      Official: 0,
      RaceWeek: 0,
      EventType: currentSessionType,
      Category: 'Sports Car',
      SimMode: 'Le Mans Ultimate',
      // Derived from the grid rather than fixed, because this is what gates
      // the Team Name column and the driver-name subtext in both widgets.
      // Fixed at 0, the team names parsed out of the entry names were correct
      // and unreachable; fixed at 1, an AI practice grid named "Ferrari 296
      // GT3" would offer a column with nothing in it. So it says what is
      // actually true of this grid: some entry carries a team.
      //
      // It also enables the pit-limiter reminder after a stop, which is the
      // other consumer. That is a fair reading -- an entry with a team name is
      // a real race entry, and the reminder is as useful there as in iRacing.
      TeamRacing: raw.drivers.some((d) => lmuTeamName(d.vehicleName)) ? 1 : 0,
      MinDrivers: 0,
      MaxDrivers: raw.maxPlayers,
      DCRuleSet: '',
      QualifierMustStartRace: 0,
      NumCarClasses: new Set(raw.drivers.map((d) => d.classId)).size,
      NumCarTypes: new Set(
        raw.drivers.map((d) => d.vehicleModel ?? d.vehicleName)
      ).size,
      HeatRacing: 0,
      BuildType: 'release',
      BuildTarget: 'linux',
      BuildVersion: String(raw.gameVersion),
      RaceFarm: 'lm',
      WeekendOptions: {
        NumStarters: 0,
        StartingGrid: '',
        QualifyScoring: '',
        CourseCautions: '',
        StandingStart: 0,
        ShortParadeLap: 0,
        Restarts: '',
        WeatherType: '',
        Skies: '',
        WindDirection: '',
        WindSpeed: '',
        WeatherTemp: '',
        RelativeHumidity: '',
        FogLevel: '',
        TimeOfDay: '',
        Date: '',
        EarthRotationSpeedupFactor: 0,
        Unofficial: 1,
        CommercialMode: '',
        NightMode: '',
        IsFixedSetup: raw.isFixedSetup ? 1 : 0,
        StrictLapsChecking: '',
        HasOpenRegistration: 0,
        HardcoreLevel: 0,
        NumJokerLaps: 0,
        IncidentLimit: '',
        IncidentWarningInitialLimit: 0,
        IncidentWarningSubsequentLimit: 0,
        FastRepairsLimit: 0,
        GreenWhiteCheckeredLimit: 0,
      },
      TelemetryOptions: {
        TelemetryDiskFile: '',
      },
    },
    SessionInfo: {
      Sessions: [
        {
          SessionNum: raw.session,
          SessionLaps: `${raw.maxLaps}`,
          SessionTime: '',
          SessionNumLapsToAvg: 0,
          SessionType: currentSessionType,
          SessionTrackRubberState: lmuGripRubber(raw.trackGripLevel),
          SessionName: currentSessionType,
          SessionSubType: null,
          SessionSkipped: 0,
          SessionRunGroupsUsed: 0,
          ResultsPositions: buildLmuResults(raw, isLmuRaceSession(raw.session)),
          ResultsFastestLap: [],
          QualifyPositions: qualiResults.map((q) => ({
            Position: q.Position,
            ClassPosition: q.ClassPosition,
            CarIdx: q.CarIdx,
            FastestLap: q.FastestLap,
            FastestTime: q.FastestTime,
          })),
          ResultsAverageLapTime: 0,
          ResultsNumCautionFlags: 0,
          ResultsNumCautionLaps: 0,
          ResultsNumLeadChanges: 0,
          ResultsLapsComplete: 0,
          ResultsOfficial: 0,
        },
      ],
    },
    CameraInfo: { Groups: [] },
    RadioInfo: { SelectedRadioNum: 0, Radios: [] },
    DriverInfo: {
      DriverCarIdx: playerIdx,
      DriverUserID: 0,
      PaceCarIdx: -1,
      DriverHeadPosX: 0,
      DriverHeadPosY: 0,
      DriverHeadPosZ: 0,
      DriverCarIsElectric: 0,
      DriverCarIdleRPM: 800,
      DriverCarRedLine: shiftLights.redline,
      DriverCarEngCylinderCount: 0,
      // Placeholder, not a measurement. LMU's shared memory reports no fuel
      // density, and nothing in the app reads this today -- but 0 kg/L is
      // physically false, so anything that later converts kg to litres with
      // it would silently produce zero or divide by it. Give it a real value
      // only once a source for one exists.
      DriverCarFuelKgPerLtr: 0,
      // 0 when neither source reports a capacity. The fuel calculator rejects
      // a non-positive tank size and falls back to estimating one, so this
      // degrades rather than lying -- see calculateRealTankCapacity.
      DriverCarFuelMaxLtr: resolveLmuFuelCapacityLtr(raw, rest),
      DriverCarMaxFuelPct: 1,
      DriverCarGearNumForward: raw.maxGears ?? 6,
      DriverCarGearNeutral: 0,
      DriverCarGearReverse: -1,
      DriverCarSLFirstRPM: shiftLights.first,
      DriverCarSLShiftRPM: shiftLights.shift,
      DriverCarSLLastRPM: shiftLights.last,
      DriverCarSLBlinkRPM: shiftLights.blink,
      DriverCarVersion: '',
      DriverPitTrkPct: 0,
      DriverCarEstLapTime: playerDriver?.estimatedLapTime ?? 0,
      DriverSetupName: '',
      DriverSetupIsModified: 0,
      DriverSetupLoadTypeName: '',
      DriverSetupPassedTech: 0,
      DriverIncidentCount: 0,
      DriverBrakeCurvingFactor: 0,
      // Index/name pairs for every compound the grid is on, merged over the
      // REST catalogue. This used to be one entry at index 0 holding the
      // player's compound name -- and since the per-car indices were empty
      // too, every row looked up index 0 and rendered the player's tyre.
      DriverTires: lmuDriverTires(raw.drivers, rest?.tireCompounds),
      Drivers: drivers,
    },
    // LMU publishes no boundary distances: the real ones are learned from the
    // player's sector changes (sectorBoundaries.ts), nominal thirds until then.
    SplitTimeInfo: {
      Sectors: [
        { SectorNum: 0, SectorStartPct: 0 },
        { SectorNum: 1, SectorStartPct: sectorBoundaries?.[0] ?? 1 / 3 },
        { SectorNum: 2, SectorStartPct: sectorBoundaries?.[1] ?? 2 / 3 },
      ],
    },
    CarSetup: { UpdateCount: 0 },
    QualifyResultsInfo: { Results: qualiResults },
    ...(trackMap ? { LmuTrackMap: trackMap } : {}),
    // Only when something was actually read. An empty object would tell a
    // consumer the API answered and reported nothing, which is a different
    // thing from never having been polled.
    ...(rest && Object.keys(rest).length > 0 ? { LmuRest: rest } : {}),
  };
}
