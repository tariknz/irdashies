import { RadioInfo } from './radio-info';
import { CameraInfo } from './camera-info';
import { SessionList, SessionResultsPosition } from './session-info';
import { WeekendInfo } from './weekend-info';
import { DriverInfo } from './driver-info';
import { SplitTimeInfo } from './split-info';
import { CarSetupInfo } from './setup-info';

export interface LmuTrackMap {
  orientation?: 'lmu-north-v2';
  active: {
    inside: string;
    outside: string;
    trackPathPoints: { x: number; y: number }[];
    totalLength: number;
  };
  startFinish: {
    line: string;
    point: { x: number; y: number; length: number };
    direction: 'anticlockwise';
  };
  turns?: {
    x?: number;
    y?: number;
    content?: string;
  }[];
}

/** One point on LMU's weather forecast for a session. */
export interface LmuWeatherNode {
  /** Where in the session this applies, as a fraction of its length, 0..1. */
  start: number;
  /** LMU's sky type index, 0..10. */
  skyType: number;
  /** Degrees Celsius. */
  temperature: number;
  /** Chance of rain as a fraction, 0..1. */
  rainChance: number;
}

/**
 * Session values LMU serves over its local REST API rather than shared memory.
 *
 * One namespaced object rather than fields scattered across SessionData, the
 * same way LmuTrackMap is carried: a later addition touches nothing outside
 * this interface. Every field optional, like Driver.CarIsAIControlled -- the
 * established way to say "only some sims report this".
 */
export interface LmuRestSession {
  /** Race time multiplier. A scaled session makes real-time projections wrong. */
  timeScale?: number;
  /** The event's qualifying is private. Says so in its practice and race too. */
  privateQualifying?: boolean;
  /**
   * The car's virtual-energy budget. Hypercars and LMDh are energy-limited
   * rather than fuel-limited, so this is the denominator that matters; the
   * numerator is mVirtualEnergy from shared memory.
   */
  maxVirtualEnergy?: number;
  /**
   * Litres of fuel per percent of virtual energy, from the garage setup.
   *
   * The conversion factor between the two budgets an energy-limited car runs
   * on, and the only thing that relates them. A setup reading 0.83 with the
   * virtual energy set to 23% carries 19.1 L, which is how the garage screen
   * arrives at both figures from one slider.
   *
   * It is a setup value, not a measurement, so it moves only when the player
   * edits the setup.
   */
  fuelRatio?: number;
  /**
   * The fuel tank in litres, as the pit screen states it.
   *
   * Preferred over every other route to the tank, because the others are
   * inferences: fuelLevelMax has to be read as litres, and mFuelCapacity is
   * shared memory's separate word for the same thing.
   */
  maxFuel?: number;
  /**
   * The top step of the garage's fuel-ratio slider.
   *
   * The ratio is litres per percent of virtual energy, so at its top step a
   * full energy load fills the tank exactly -- which makes this bound the tank
   * in litres, and a usable fallback when maxFuel is not being served.
   */
  fuelLevelMax?: number;
  forecast?: {
    practice?: LmuWeatherNode[];
    qualify?: LmuWeatherNode[];
    race?: LmuWeatherNode[];
  };
  /**
   * Driver nationality as ISO 3166-1 alpha-2, keyed by the driver name the
   * sim reports, from `/rest/multiplayer/teams`.
   *
   * Keyed by name rather than by index or id because that endpoint carries
   * neither -- it is a bare map of names. Names are unique within a session,
   * so this is sound, but it means an entry only matches while the scoring
   * name and the teams name agree.
   *
   * Absent outside multiplayer: a single-player grid has no teams payload,
   * and the AI have no nationality to report.
   */
  nationalities?: Record<string, string>;
  /**
   * The driver's awarded badge identifier, e.g. 'sr-saint', keyed by the
   * driver name the sim reports, from the same `/rest/multiplayer/teams`
   * payload as `nationalities`.
   *
   * The value is opaque -- a key into the badge artwork, not something to
   * interpret. Served for every connected driver the server knows a badge
   * for, including some whose nationality is empty.
   */
  badges?: Record<string, string>;
  /**
   * The entrant each car is run by, keyed by CarIdx, from `fullTeamName` on
   * `/rest/watch/standings`.
   *
   * The authoritative answer, and the reason this endpoint is polled at all.
   * Shared memory has no team field; the fallback parses the prefix of the
   * entry name, which carries the season with it -- "Proton Competition 2026
   * #77:LM" yields "Proton Competition 2026" where this endpoint states
   * "Proton Competition".
   *
   * Keyed by the payload's `slotID`, which is the scoring slot id and so this
   * app's CarIdx. By slot rather than by driver name, unlike `nationalities`:
   * a team runs a car, and the driver in it changes at every stop of an
   * endurance race.
   */
  teamNames?: Record<number, string>;
  /**
   * The car number the session assigns each entry, keyed by CarIdx, from
   * `carNumber` on `/rest/watch/standings`.
   *
   * Online races assign numbers by slot (1..N) that differ from the livery
   * number in the entry name, and the game shows this one. Absent offline,
   * where the entry-name number is used instead.
   */
  carNumbers?: Record<number, string>;
  /**
   * The session's compounds in index order, from
   * `/rest/garage/UIScreen/TireManagement`.
   *
   * Position is the compound index per-wheel telemetry reports, so a hole is
   * kept as an empty string rather than removed -- filtering one out would
   * renumber every compound after it. Merged into DriverInfo.DriverTires with
   * what the grid itself states, which wins where the two disagree.
   */
  tireCompounds?: string[];
}

/**
 * Information about the current session, stored as yaml.
 * Does not update as much as telemetry.
 * @todo the CarSetup types are incomplete. Help wanted!
 */
export interface SessionData {
  WeekendInfo: WeekendInfo;
  SessionInfo: SessionList;
  CameraInfo: CameraInfo;
  RadioInfo: RadioInfo;
  DriverInfo: DriverInfo;
  SplitTimeInfo: SplitTimeInfo;
  CarSetup: CarSetupInfo;
  QualifyResultsInfo?: { Results: SessionResultsPosition[] | null };
  LmuTrackMap?: LmuTrackMap;
  LmuRest?: LmuRestSession;
}
