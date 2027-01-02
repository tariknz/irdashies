import {
  CLASS_COLOURS_FASTEST_FIRST,
  compileLeagueCarPattern,
  LEAGUE_CLASS_ID_BASE,
  LMU_CLASS_COLOURS,
  normalizeLeagueName,
  parseLeagueDriverKey,
  type Driver,
  type League,
  type LeagueCondition,
  type Session,
  type Telemetry,
} from '@irdashies/types';

type DriverTest = (driver: Driver) => boolean;

interface CompiledClass {
  id: number;
  key: string;
  name: string;
  color: number;
  speed: number;
}

interface CompiledRule {
  test: DriverTest;
  leagueClass?: CompiledClass;
  nickname?: string;
}

export interface CompiledLeague {
  rules: CompiledRule[];
  ignore: DriverTest[];
  fallback: League['fallback'];
  fallbackClass?: CompiledClass;
  neverHideOwnCar: boolean;
}

const NEVER: DriverTest = () => false;

interface NormalizedNames {
  user: string;
  team: string;
}

// Every name rule tests every driver, so each driver's names are normalized
// once per session object rather than once per rule.
const normalizedNames = new WeakMap<Driver, NormalizedNames>();

const namesOf = (driver: Driver): NormalizedNames => {
  let names = normalizedNames.get(driver);
  if (!names) {
    names = {
      user: normalizeLeagueName(driver.UserName),
      team: normalizeLeagueName(driver.TeamName),
    };
    normalizedNames.set(driver, names);
  }
  return names;
};

const compare = (actual: unknown, op: 'lt' | 'gt', limit: number) =>
  typeof actual === 'number' &&
  Number.isFinite(actual) &&
  (op === 'lt' ? actual < limit : actual > limit);

const reported = (pattern: RegExp, value: string | null | undefined) =>
  typeof value === 'string' && value !== '' && pattern.test(value);

const compileCondition = (condition: LeagueCondition): DriverTest => {
  switch (condition.type) {
    case 'driver': {
      const key = parseLeagueDriverKey(condition.value);
      if (key.kind === 'carNumber') {
        const number = key.value;
        return number
          ? (d) => String(d.CarNumber ?? '').trim() === number
          : NEVER;
      }
      if (key.kind === 'userId') {
        const id = key.value;
        return (d) => d.UserID === id;
      }
      const name = key.value;
      return name
        ? (d) => {
            const names = namesOf(d);
            return names.user === name || names.team === name;
          }
        : NEVER;
    }
    case 'iRating': {
      const { op, value } = condition;
      return (d) => d.IRating > 0 && compare(d.IRating, op, value);
    }
    case 'safetyRating': {
      const { op, value } = condition;
      return (d) =>
        typeof d.LicSubLevel === 'number' &&
        (d.IRating > 0 || d.LicSubLevel > 0) &&
        compare(d.LicSubLevel / 100, op, value);
    }
    case 'carName': {
      const pattern = compileLeagueCarPattern(condition.pattern);
      if (!pattern) return NEVER;
      return (d) =>
        reported(pattern, d.CarScreenName) ||
        reported(pattern, d.CarScreenNameShort) ||
        reported(pattern, d.CarModel);
    }
    case 'carClass': {
      const pattern = compileLeagueCarPattern(condition.value);
      return pattern ? (d) => reported(pattern, d.CarClassShortName) : NEVER;
    }
    case 'carNumberRange': {
      if (condition.min === null && condition.max === null) return NEVER;
      // "Between 199 and 100" is read as between 100 and 199.
      const reversed =
        condition.min !== null &&
        condition.max !== null &&
        condition.min > condition.max;
      const min = reversed ? condition.max : condition.min;
      const max = reversed ? condition.min : condition.max;
      return (d) => {
        const text = String(d.CarNumber ?? '').trim();
        if (!/^\d+$/.test(text)) return false;
        const number = Number(text);
        return (
          (min === null || number >= min) && (max === null || number <= max)
        );
      };
    }
  }
};

const compileConditions = (conditions: LeagueCondition[]): DriverTest => {
  if (conditions.length === 0) return NEVER;
  const tests = conditions.map(compileCondition);
  return (driver) => tests.every((test) => test(driver));
};

const SIM_COLOR_VALUES: ReadonlySet<number> = new Set([
  0,
  0xffffff,
  ...CLASS_COLOURS_FASTEST_FIRST,
  ...Object.values(LMU_CLASS_COLOURS),
]);

export const leagueColorNumber = (hex: string) => {
  const parsed = Number.parseInt(hex.slice(1), 16);
  let value = Number.isFinite(parsed) ? parsed & 0xffffff : 0xfffffe;
  for (let bit = 1; SIM_COLOR_VALUES.has(value) && bit <= 0x80; bit <<= 1)
    value ^= bit;
  return value;
};

export const compileLeague = (league: League): CompiledLeague => {
  const classes = new Map<string, CompiledClass>(
    league.classes.map((leagueClass, index) => [
      leagueClass.id,
      {
        id: LEAGUE_CLASS_ID_BASE + index,
        key: `${league.id}/${leagueClass.id}`,
        name: leagueClass.name,
        color: leagueColorNumber(leagueClass.color),
        speed: leagueClass.speed,
      },
    ])
  );
  return {
    rules: league.rules.map((rule) => ({
      test: compileConditions(rule.conditions),
      leagueClass: rule.classId ? classes.get(rule.classId) : undefined,
      nickname: rule.nickname?.trim() || undefined,
    })),
    ignore: league.ignoreRules.map((rule) =>
      compileConditions(rule.conditions)
    ),
    fallback: league.fallback,
    fallbackClass:
      league.fallback === 'class' && league.fallbackClassId
        ? classes.get(league.fallbackClassId)
        : undefined,
    neverHideOwnCar: league.neverHideOwnCar !== false,
  };
};

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('')
    .slice(0, 3);

export const NO_CLASS_OVERRIDE = -2147483648;

export interface LeagueFramePlan {
  classOverride: Int32Array;
  hidden: Uint8Array;
  hiddenCount: number;
  classChanged: boolean;
}

export interface LeagueSessionResult {
  session: Session;
  plan: LeagueFramePlan | null;
}

interface Ranked {
  Position: number;
  ClassPosition: number;
  CarIdx: number;
}

const UNKNOWN_CLASS = Number.NaN;

const simLeader = (
  results: readonly Ranked[] | null | undefined,
  renumber: boolean
): { LeagueSimLeaderCarIdx?: number } => {
  if (!renumber || !Array.isArray(results)) return {};
  const leader = results.find((result) => result.Position === 1);
  return leader ? { LeagueSimLeaderCarIdx: leader.CarIdx } : {};
};

const rerank = <T extends Ranked>(
  results: T[] | null | undefined,
  hidden: ReadonlySet<number>,
  classOf: ReadonlyMap<number, number>,
  renumberOverall: boolean
): T[] | null | undefined => {
  if (!Array.isArray(results)) return results;
  // iRacing numbers race results from 1 but qualifying results and grids
  // from 0, so renumbering continues from the list's own first position,
  // taken before a hidden pole sitter is dropped.
  const firstPosition = results.reduce(
    (lowest, result) =>
      result.ClassPosition < 0 ? lowest : Math.min(lowest, result.Position),
    Number.POSITIVE_INFINITY
  );
  const base = firstPosition <= 0 ? 0 : 1;
  const kept = results
    .filter((result) => !hidden.has(result.CarIdx))
    .sort((a, b) => a.Position - b.Position);
  const classCounts = new Map<number, number>();
  let rank = 0;
  return kept.map((result) => {
    if (result.ClassPosition < 0) return { ...result };
    const classId = classOf.get(result.CarIdx) ?? UNKNOWN_CLASS;
    const classPosition = classCounts.get(classId) ?? 0;
    classCounts.set(classId, classPosition + 1);
    const position = renumberOverall ? base + rank : result.Position;
    rank += 1;
    return {
      ...result,
      Position: position,
      ClassPosition: classPosition,
    };
  });
};

export const applyLeagueToSession = (
  raw: Session,
  league: CompiledLeague
): LeagueSessionResult => {
  const info = raw.DriverInfo;
  const drivers = info?.Drivers;
  if (!info || !Array.isArray(drivers)) return { session: raw, plan: null };
  const playerCarIdx = info.DriverCarIdx;
  const visible: Driver[] = [];
  const hiddenDrivers: Driver[] = [];
  const hidden = new Set<number>();
  const overrides = new Map<number, number>();
  let changed = false;
  for (const driver of drivers) {
    if (driver.CarIsPaceCar || driver.IsSpectator) {
      visible.push(driver);
      continue;
    }
    const canHide = !league.neverHideOwnCar || driver.CarIdx !== playerCarIdx;
    if (canHide && league.ignore.some((test) => test(driver))) {
      hiddenDrivers.push(driver);
      hidden.add(driver.CarIdx);
      continue;
    }
    const rule = league.rules.find((candidate) => candidate.test(driver));
    const leagueClass = rule?.leagueClass ?? league.fallbackClass;
    if (!leagueClass && league.fallback === 'ignore' && canHide) {
      hiddenDrivers.push(driver);
      hidden.add(driver.CarIdx);
      continue;
    }
    const nickname = rule?.nickname;
    if (!leagueClass && !nickname) {
      visible.push(driver);
      continue;
    }
    changed = true;
    const next: Driver = {
      ...driver,
      SimCarClassID: driver.CarClassID,
      SimCarClassShortName: driver.CarClassShortName,
      SimUserName: driver.UserName,
    };
    if (leagueClass) {
      next.CarClassID = leagueClass.id;
      next.CarClassShortName = leagueClass.name;
      next.CarClassRelSpeed = leagueClass.speed;
      next.CarClassColor = leagueClass.color;
      next.LeagueClassKey = leagueClass.key;
      overrides.set(driver.CarIdx, leagueClass.id);
    }
    if (nickname) {
      next.UserName = nickname;
      next.AbbrevName = nickname;
      next.Initials = initials(nickname);
    }
    visible.push(next);
  }
  if (!changed && hidden.size === 0) return { session: raw, plan: null };

  const classChanged = overrides.size > 0;
  let plan: LeagueFramePlan | null = null;
  let sessionInfo = raw.SessionInfo;
  let qualifyResults = raw.QualifyResultsInfo;
  let weekendInfo = raw.WeekendInfo;
  let singleClassColor: number | undefined;
  if (classChanged || hidden.size > 0) {
    // Widgets decide between single- and multi-class layouts on this count,
    // so it follows the league classes and the cars still shown.
    const shownClasses = new Set<number>();
    for (const driver of visible) {
      if (!driver.CarIsPaceCar && !driver.IsSpectator)
        shownClasses.add(driver.CarClassID);
    }
    if (weekendInfo && shownClasses.size > 0) {
      weekendInfo = { ...weekendInfo, NumCarClasses: shownClasses.size };
    }
    if (shownClasses.size === 1) {
      const shown = visible.find(
        (driver) => !driver.CarIsPaceCar && !driver.IsSpectator
      );
      if (shown && shown.CarClassID >= LEAGUE_CLASS_ID_BASE)
        singleClassColor = shown.CarClassColor;
    }
    const size = Math.max(
      64,
      ...drivers.map((driver) => driver.CarIdx + 1).filter(Number.isFinite)
    );
    const classOverride = new Int32Array(size).fill(NO_CLASS_OVERRIDE);
    for (const [carIdx, classId] of overrides) classOverride[carIdx] = classId;
    const hiddenFlags = new Uint8Array(size);
    for (const carIdx of hidden) hiddenFlags[carIdx] = 1;
    plan = {
      classOverride,
      hidden: hiddenFlags,
      hiddenCount: hidden.size,
      classChanged,
    };
    const classOf = new Map<number, number>(
      visible.map((driver) => [driver.CarIdx, driver.CarClassID])
    );
    const renumber = hidden.size > 0;
    if (sessionInfo?.Sessions) {
      sessionInfo = {
        ...sessionInfo,
        Sessions: sessionInfo.Sessions.map((entry) => ({
          ...entry,
          ...simLeader(entry.ResultsPositions, renumber),
          ResultsPositions:
            rerank(entry.ResultsPositions, hidden, classOf, renumber) ?? null,
          ResultsFastestLap: Array.isArray(entry.ResultsFastestLap)
            ? entry.ResultsFastestLap.filter((lap) => !hidden.has(lap.CarIdx))
            : entry.ResultsFastestLap,
          ...(entry.QualifyPositions
            ? {
                QualifyPositions:
                  rerank(entry.QualifyPositions, hidden, classOf, renumber) ??
                  undefined,
              }
            : {}),
        })),
      };
    }
    if (qualifyResults) {
      qualifyResults = {
        ...qualifyResults,
        Results:
          rerank(qualifyResults.Results, hidden, classOf, renumber) ?? null,
      };
    }
  }

  return {
    session: {
      ...raw,
      ...(weekendInfo ? { WeekendInfo: weekendInfo } : {}),
      DriverInfo: {
        ...info,
        Drivers: visible,
        LeagueHiddenDrivers: hiddenDrivers,
        ...(singleClassColor !== undefined
          ? { LeagueSingleClassColor: singleClassColor }
          : {}),
      },
      SessionInfo: sessionInfo,
      ...(qualifyResults ? { QualifyResultsInfo: qualifyResults } : {}),
    },
    plan,
  };
};

interface NumberCell {
  value: number[];
}

const sameNumbers = (a: readonly number[], b: readonly number[]) => {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return false;
  }
  return true;
};

const copyInto = (target: number[], source: ArrayLike<number>) => {
  target.length = source.length;
  for (let index = 0; index < source.length; index += 1)
    target[index] = Number(source[index]);
};

export class LeagueFrameRewriter {
  private plan: LeagueFramePlan | null = null;
  private readonly lastClasses: number[] = [];
  private readonly lastPositions: number[] = [];
  private readonly outClasses: number[] = [];
  private readonly outPositions: number[] = [];
  private readonly outClassPositions: number[] = [];
  private readonly order: number[] = [];
  private readonly classCounts = new Map<number, number>();
  private classCell: NumberCell = { value: [] };
  private positionCell: NumberCell = { value: [] };
  private classPositionCell: NumberCell = { value: [] };
  private valid = false;

  setPlan(plan: LeagueFramePlan | null) {
    this.plan = plan;
    this.valid = false;
  }

  apply(frame: Telemetry) {
    const plan = this.plan;
    if (!plan) {
      if (frame.LeagueSimCarIdxPosition || frame.LeagueSimCarIdxClassPosition) {
        delete frame.LeagueSimCarIdxPosition;
        delete frame.LeagueSimCarIdxClassPosition;
      }
      return;
    }
    const positionCell = frame.CarIdxPosition;
    if (positionCell === this.positionCell) return;
    const classes = frame.CarIdxClass?.value;
    const positions = positionCell?.value;
    if (!Array.isArray(classes) || !Array.isArray(positions)) return;
    if (
      !this.valid ||
      !sameNumbers(classes, this.lastClasses) ||
      !sameNumbers(positions, this.lastPositions)
    ) {
      copyInto(this.lastClasses, classes);
      copyInto(this.lastPositions, positions);
      this.compute(plan);
      this.valid = true;
    }
    frame.LeagueSimCarIdxPosition = positionCell;
    frame.LeagueSimCarIdxClassPosition = frame.CarIdxClassPosition;
    frame.CarIdxClass = this.classCell;
    frame.CarIdxPosition = this.positionCell;
    frame.CarIdxClassPosition = this.classPositionCell;
  }

  private compute(plan: LeagueFramePlan) {
    const classes = this.lastClasses;
    const positions = this.lastPositions;
    const count = Math.max(classes.length, positions.length);
    const outClasses = this.outClasses;
    const outPositions = this.outPositions;
    const outClassPositions = this.outClassPositions;
    const order = this.order;
    outClasses.length = count;
    outPositions.length = count;
    outClassPositions.length = count;
    order.length = 0;
    for (let carIdx = 0; carIdx < count; carIdx += 1) {
      const hidden = plan.hidden[carIdx] === 1;
      const override = plan.classOverride[carIdx] ?? NO_CLASS_OVERRIDE;
      outClasses[carIdx] = hidden
        ? -1
        : override !== NO_CLASS_OVERRIDE
          ? override
          : (classes[carIdx] ?? -1);
      outPositions[carIdx] = 0;
      outClassPositions[carIdx] = 0;
      const position = positions[carIdx] ?? 0;
      if (!hidden && position > 0) order.push(carIdx);
    }
    order.sort((a, b) => (positions[a] ?? 0) - (positions[b] ?? 0) || a - b);
    const counts = this.classCounts;
    counts.clear();
    for (let rank = 0; rank < order.length; rank += 1) {
      const carIdx = order[rank];
      const classId = outClasses[carIdx];
      const classPosition = (counts.get(classId) ?? 0) + 1;
      counts.set(classId, classPosition);
      outPositions[carIdx] =
        plan.hiddenCount > 0 ? rank + 1 : (positions[carIdx] ?? 0);
      outClassPositions[carIdx] = classPosition;
    }
    if (!sameNumbers(outClasses, this.classCell.value))
      this.classCell = { value: outClasses.slice() };
    if (!sameNumbers(outPositions, this.positionCell.value))
      this.positionCell = { value: outPositions.slice() };
    if (!sameNumbers(outClassPositions, this.classPositionCell.value))
      this.classPositionCell = { value: outClassPositions.slice() };
  }
}
