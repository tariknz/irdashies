export type LeagueComparison = 'lt' | 'gt';

export type LeagueCondition =
  | { type: 'driver'; value: string }
  | { type: 'iRating'; op: LeagueComparison; value: number }
  | { type: 'safetyRating'; op: LeagueComparison; value: number }
  | { type: 'carName'; pattern: string }
  | { type: 'carClass'; value: string }
  | { type: 'carNumberRange'; min: number | null; max: number | null };

export type LeagueConditionType = LeagueCondition['type'];

export interface LeagueClass {
  id: string;
  name: string;
  color: string;
  speed: number;
}

export interface LeagueRule {
  id: string;
  conditions: LeagueCondition[];
  classId?: string;
  nickname?: string;
}

export interface LeagueIgnoreRule {
  id: string;
  conditions: LeagueCondition[];
}

export type LeagueFallback = 'sim' | 'ignore' | 'class';

export interface League {
  id: string;
  name: string;
  classes: LeagueClass[];
  rules: LeagueRule[];
  ignoreRules: LeagueIgnoreRule[];
  fallback: LeagueFallback;
  fallbackClassId?: string;
  neverHideOwnCar?: boolean;
}

export interface ProfileLeague {
  enabled: boolean;
  leagueId: string | null;
}

export interface LeagueSettings {
  enabled: boolean;
  activeLeagueId: string | null;
  leagues: League[];
  profileId?: string;
}

export interface LeagueBridge {
  getSettings(): Promise<LeagueSettings>;
  saveSettings(settings: LeagueSettings): Promise<LeagueSettings>;
  exportLeague(league: League): Promise<boolean>;
  onSettingsChanged(callback: (settings: LeagueSettings) => void): () => void;
  /**
   * Hands main an edit that is waiting for its save, so it is saved even if
   * the window closes or the app quits first. A save of any value clears it.
   */
  holdDraft?(settings: LeagueSettings): void;
}

export const LEAGUE_CLASS_ID_BASE = 900000;

/**
 * Names the class a car is ranked in under league mode. League classes are
 * named by league and class id, since class numbers are reused by every
 * league; a car left in its sim class is named by that class.
 */
export const leagueClassKeyOf = (driver: {
  LeagueClassKey?: string;
  CarClassID: number;
}): string => driver.LeagueClassKey ?? `sim:${driver.CarClassID}`;

export const LEAGUE_DRAFT_EVENT = 'league:draft';

export const LEAGUE_CLASS_DEFAULT_COLOR = '#dc2626';

export const EMPTY_LEAGUE_SETTINGS: LeagueSettings = {
  enabled: false,
  activeLeagueId: null,
  leagues: [],
};

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const readText = (value: unknown, maxLength = 200) =>
  typeof value === 'string' ? value.slice(0, maxLength) : undefined;

const readFinite = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

const readComparison = (value: unknown): LeagueComparison | undefined =>
  value === 'lt' || value === 'gt' ? value : undefined;

const readCarNumber = (value: unknown): number | null => {
  const number = readFinite(value);
  return number !== undefined && number >= 0 ? Math.trunc(number) : null;
};

export const normalizeLeagueCondition = (
  value: unknown
): LeagueCondition | undefined => {
  if (!isRecord(value)) return undefined;
  switch (value.type) {
    case 'driver': {
      const text = readText(value.value);
      return text !== undefined ? { type: 'driver', value: text } : undefined;
    }
    case 'iRating':
    case 'safetyRating': {
      const op = readComparison(value.op);
      const number = readFinite(value.value);
      return op && number !== undefined
        ? { type: value.type, op, value: number }
        : undefined;
    }
    case 'carName': {
      const pattern = readText(value.pattern, 500);
      return pattern !== undefined ? { type: 'carName', pattern } : undefined;
    }
    case 'carClass': {
      const text = readText(value.value, 500);
      return text !== undefined ? { type: 'carClass', value: text } : undefined;
    }
    case 'carNumberRange':
      return {
        type: 'carNumberRange',
        min: readCarNumber(value.min),
        max: readCarNumber(value.max),
      };
    default:
      return undefined;
  }
};

const readConditions = (value: unknown): LeagueCondition[] =>
  Array.isArray(value)
    ? value
        .map(normalizeLeagueCondition)
        .filter((condition) => condition !== undefined)
    : [];

const readClass = (value: unknown): LeagueClass | undefined => {
  if (!isRecord(value)) return undefined;
  const id = readText(value.id);
  const color = readText(value.color);
  if (!id) return undefined;
  return {
    id,
    name: readText(value.name, 60) ?? '',
    color:
      color && HEX_COLOR.test(color)
        ? color.toLowerCase()
        : LEAGUE_CLASS_DEFAULT_COLOR,
    speed: readFinite(value.speed) ?? 0,
  };
};

const readRule = (value: unknown): LeagueRule | undefined => {
  if (!isRecord(value)) return undefined;
  const id = readText(value.id);
  if (!id) return undefined;
  const classId = readText(value.classId);
  const nickname = readText(value.nickname, 60);
  return {
    id,
    conditions: readConditions(value.conditions),
    ...(classId ? { classId } : {}),
    ...(nickname ? { nickname } : {}),
  };
};

const readIgnoreRule = (value: unknown): LeagueIgnoreRule | undefined => {
  if (!isRecord(value)) return undefined;
  const id = readText(value.id);
  return id ? { id, conditions: readConditions(value.conditions) } : undefined;
};

const uniqueById = <T extends { id: string }>(items: T[]): T[] => {
  const seen = new Set<string>();
  return items.filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
};

export const normalizeLeague = (value: unknown): League | undefined => {
  if (!isRecord(value)) return undefined;
  const id = readText(value.id);
  if (!id) return undefined;
  const fallbackClassId = readText(value.fallbackClassId);
  return {
    id,
    name: readText(value.name, 80) ?? '',
    classes: uniqueById(
      Array.isArray(value.classes)
        ? value.classes.map(readClass).filter((c) => c !== undefined)
        : []
    ),
    rules: uniqueById(
      Array.isArray(value.rules)
        ? value.rules.map(readRule).filter((r) => r !== undefined)
        : []
    ),
    ignoreRules: uniqueById(
      Array.isArray(value.ignoreRules)
        ? value.ignoreRules.map(readIgnoreRule).filter((r) => r !== undefined)
        : []
    ),
    fallback:
      value.fallback === 'ignore' || value.fallback === 'class'
        ? value.fallback
        : 'sim',
    ...(fallbackClassId ? { fallbackClassId } : {}),
    ...(value.neverHideOwnCar === false ? { neverHideOwnCar: false } : {}),
  };
};

export const normalizeLeagueSettings = (
  value: unknown
): LeagueSettings | undefined => {
  if (!isRecord(value)) return undefined;
  const leagues = uniqueById(
    Array.isArray(value.leagues)
      ? value.leagues.map(normalizeLeague).filter((l) => l !== undefined)
      : []
  );
  const activeId = readText(value.activeLeagueId);
  const activeLeagueId =
    activeId && leagues.some((league) => league.id === activeId)
      ? activeId
      : (leagues[0]?.id ?? null);
  const profileId = readText(value.profileId);
  return {
    enabled: value.enabled === true && activeLeagueId !== null,
    activeLeagueId,
    leagues,
    ...(profileId ? { profileId } : {}),
  };
};

export const normalizeProfileLeague = (
  value: unknown
): ProfileLeague | undefined => {
  if (!isRecord(value)) return undefined;
  const leagueId = readText(value.leagueId);
  return { enabled: value.enabled === true, leagueId: leagueId || null };
};

export const leagueSettingsForProfile = (
  leagues: League[],
  selection: ProfileLeague | undefined
): LeagueSettings => {
  const chosen = leagues.find((league) => league.id === selection?.leagueId);
  return {
    enabled: selection?.enabled === true && chosen !== undefined,
    activeLeagueId: chosen?.id ?? leagues[0]?.id ?? null,
    leagues,
  };
};

export const activeLeague = (
  settings: LeagueSettings | null | undefined
): League | undefined =>
  settings?.enabled
    ? settings.leagues.find((league) => league.id === settings.activeLeagueId)
    : undefined;

export type LeagueDriverKey =
  | { kind: 'carNumber'; value: string }
  | { kind: 'userId'; value: number }
  | { kind: 'name'; value: string };

export const parseLeagueDriverKey = (text: string): LeagueDriverKey => {
  const value = text.trim();
  if (value.startsWith('#')) {
    return { kind: 'carNumber', value: value.slice(1).trim() };
  }
  if (/^\d+$/.test(value)) return { kind: 'userId', value: Number(value) };
  return { kind: 'name', value: normalizeLeagueName(value) };
};

/**
 * Accepts any value: iRacing's session YAML yields a number for an all-digit
 * UserName or TeamName, and a string method on it would throw.
 */
export const normalizeLeagueName = (name: string | number | null | undefined) =>
  String(name ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();

export const LEAGUE_PATTERN_MAX_LENGTH = 200;
export const LEAGUE_PATTERN_MAX_REPEATS = 3;
export const LEAGUE_PATTERN_MAX_UNBOUNDED = 2;

export type LeaguePatternProblem = 'invalid' | 'risky';

const quantifierLength = (pattern: string, index: number): number => {
  const char = pattern[index];
  if (char === '*' || char === '+' || char === '?') return 1;
  if (char !== '{') return 0;
  return /^\{\d+(,\d*)?\}/.exec(pattern.slice(index))?.[0].length ?? 0;
};

const isUnbounded = (pattern: string, index: number) => {
  const char = pattern[index];
  return (
    char === '*' ||
    char === '+' ||
    (char === '{' && /^\{\d+,\}/.test(pattern.slice(index)))
  );
};

const repeatsMoreThanOnce = (pattern: string, index: number) => {
  const char = pattern[index];
  if (char === '*' || char === '+') return true;
  if (char !== '{') return false;
  const bounds = /^\{(\d+)(,(\d*))?\}/.exec(pattern.slice(index));
  if (!bounds) return false;
  if (bounds[2] === undefined) return Number(bounds[1]) > 1;
  return bounds[3] === '' || Number(bounds[3]) > 1;
};

export const hasRiskyLeagueCarRepetition = (pattern: string) => {
  if (/\\[1-9]|\\k</.test(pattern)) return true;
  const alternating: boolean[] = [];
  let choices = 0;
  let unbounded = 0;
  let inClass = false;
  const skipQuantifier = (index: number) => {
    const length = quantifierLength(pattern, index);
    if (!length) return index - 1;
    const end = index + length - 1;
    return pattern[end + 1] === '?' ? end + 1 : end;
  };
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index];
    if (char === '\\') {
      index += 1;
    } else if (inClass) {
      if (char === ']') inClass = false;
    } else if (char === '[') {
      inClass = true;
    } else if (char === '(') {
      alternating.push(false);
      if (pattern[index + 1] === '?') {
        index += 1;
        if (':=!<'.includes(pattern[index + 1] ?? '')) index += 1;
        if ('=!'.includes(pattern[index + 1] ?? '') && pattern[index] === '<')
          index += 1;
      }
    } else if (char === ')') {
      if (alternating.pop()) choices += 1;
      if (repeatsMoreThanOnce(pattern, index + 1)) return true;
      if (quantifierLength(pattern, index + 1)) {
        choices += 1;
        index = skipQuantifier(index + 1);
      }
    } else if (char === '|') {
      if (alternating.length === 0) {
        choices = 0;
        unbounded = 0;
      } else alternating[alternating.length - 1] = true;
    } else if (quantifierLength(pattern, index)) {
      choices += 1;
      if (isUnbounded(pattern, index)) unbounded += 1;
      index = skipQuantifier(index);
    }
    if (
      choices > LEAGUE_PATTERN_MAX_REPEATS ||
      unbounded > LEAGUE_PATTERN_MAX_UNBOUNDED
    )
      return true;
  }
  return false;
};

export const leagueCarPatternProblem = (
  pattern: string
): LeaguePatternProblem | undefined => {
  if (!pattern.trim()) return undefined;
  try {
    new RegExp(pattern, 'i');
  } catch {
    return 'invalid';
  }
  return pattern.length > LEAGUE_PATTERN_MAX_LENGTH ||
    hasRiskyLeagueCarRepetition(pattern)
    ? 'risky'
    : undefined;
};

export const compileLeagueCarPattern = (pattern: string): RegExp | null => {
  if (!pattern.trim() || leagueCarPatternProblem(pattern)) return null;
  return new RegExp(pattern, 'i');
};
