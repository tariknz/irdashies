import {
  LEAGUE_CLASS_DEFAULT_COLOR,
  normalizeLeagueName,
  parseLeagueDriverKey,
  type Driver,
  type League,
  type LeagueClass,
  type LeagueRule,
} from '@irdashies/types';

export const newLeagueId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

export const createLeague = (name: string): League => ({
  id: newLeagueId(),
  name,
  classes: [],
  rules: [],
  ignoreRules: [],
  fallback: 'sim',
});

export const LEAGUE_COLOR_SWATCHES: readonly { name: string; hex: string }[] = [
  { name: 'league.color.irDashiesRed', hex: LEAGUE_CLASS_DEFAULT_COLOR },
  { name: 'common:color.red', hex: '#ef4444' },
  { name: 'common:color.orange', hex: '#f97316' },
  { name: 'common:color.amber', hex: '#f59e0b' },
  { name: 'common:color.yellow', hex: '#eab308' },
  { name: 'common:color.lime', hex: '#84cc16' },
  { name: 'common:color.green', hex: '#22c55e' },
  { name: 'common:color.emerald', hex: '#10b981' },
  { name: 'common:color.teal', hex: '#14b8a6' },
  { name: 'common:color.cyan', hex: '#06b6d4' },
  { name: 'common:color.sky', hex: '#0ea5e9' },
  { name: 'common:color.blue', hex: '#3b82f6' },
  { name: 'common:color.indigo', hex: '#6366f1' },
  { name: 'common:color.violet', hex: '#8b5cf6' },
  { name: 'common:color.purple', hex: '#a855f7' },
  { name: 'common:color.fuchsia', hex: '#d946ef' },
  { name: 'common:color.pink', hex: '#ec4899' },
  { name: 'common:color.rose', hex: '#f43f5e' },
];

const COPY_SUFFIX = ' - copy';
const LEAGUE_NAME_MAX = 80;

export const duplicateLeague = (league: League): League => ({
  ...structuredClone(league),
  id: newLeagueId(),
  name: `${(league.name.trim() || 'Untitled league').slice(
    0,
    LEAGUE_NAME_MAX - COPY_SUFFIX.length
  )}${COPY_SUFFIX}`,
});

export const FIRST_LEAGUE_CLASS_SPEED = 300;

export const nextLeagueClassSpeed = (existing: readonly LeagueClass[]) => {
  const previous = existing.at(-1);
  return previous ? previous.speed - 1 : FIRST_LEAGUE_CLASS_SPEED;
};

export const createLeagueClass = (
  existing: readonly LeagueClass[]
): LeagueClass => ({
  id: newLeagueId(),
  name: `Class ${existing.length + 1}`,
  color: LEAGUE_CLASS_DEFAULT_COLOR,
  speed: nextLeagueClassSpeed(existing),
});

const driverKeyText = (value: string) => {
  const key = parseLeagueDriverKey(value);
  if (key.kind === 'carNumber') return `#${key.value}`;
  if (key.kind === 'userId') return String(key.value);
  return value.trim().replace(/\s+/g, ' ');
};

export const singleDriverKey = (rule: LeagueRule): string | undefined => {
  const [condition, ...rest] = rule.conditions;
  return condition?.type === 'driver' && rest.length === 0
    ? driverKeyText(condition.value)
    : undefined;
};

const driverRule = (
  value: string,
  classId?: string,
  nickname?: string
): LeagueRule => ({
  id: newLeagueId(),
  conditions: [{ type: 'driver', value }],
  ...(classId ? { classId } : {}),
  ...(nickname ? { nickname } : {}),
});

export interface CsvRow {
  key: string;
  className: string;
  color?: string;
  speed?: number;
  nickname?: string;
}

export interface ParsedCsv {
  rows: CsvRow[];
  skipped: number;
}

const normalizeColor = (value: string): string | undefined => {
  const text = value.trim().replace(/^#/, '').toLowerCase();
  if (/^[0-9a-f]{6}$/.test(text)) return `#${text}`;
  if (/^[0-9a-f]{3}$/.test(text))
    return `#${[...text].map((digit) => digit + digit).join('')}`;
  return undefined;
};

const readSpeed = (value: string): number | undefined => {
  const text = value.trim().replace(',', '.');
  if (!text) return undefined;
  const number = Number(text);
  return Number.isFinite(number) ? number : undefined;
};

const HEADER_KEY =
  /^((i?racing\s+)?(id|user\s*id|customer\s*id)|driver(\s+name)?|name|car(\s+(number|#))?|number|#|key)$/i;

const unquoted = (line: string) => line.replace(/"(?:[^"]|"")*"/g, '');

const splitLine = (line: string) => {
  const outside = unquoted(line);
  const separator = outside.includes(';')
    ? ';'
    : outside.includes('\t')
      ? '\t'
      : ',';
  const fields: string[] = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quoted) {
      if (char === '"' && line[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"' && !field.trim()) {
      field = '';
      quoted = true;
    } else if (char === separator) {
      fields.push(field.trim());
      field = '';
    } else {
      field += char;
    }
  }
  fields.push(field.trim());
  return fields;
};

export const parseLeagueCsv = (text: string): ParsedCsv => {
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((line) => line.trim());
  const rows: CsvRow[] = [];
  let skipped = 0;
  lines.forEach((line, index) => {
    const [key = '', className = '', color = '', speed = '', nickname = ''] =
      splitLine(line);
    const parsedColor = normalizeColor(color);
    const parsedSpeed = readSpeed(speed);
    const valuesUnreadable =
      parsedColor === undefined && parsedSpeed === undefined;
    const isHeader =
      index === 0 &&
      valuesUnreadable &&
      ((color.trim() !== '' && speed.trim() !== '') ||
        (/^(league\s+)?class(\s+name)?$/i.test(className.trim()) &&
          HEADER_KEY.test(key.trim())));
    if (isHeader) return;
    if (!key || !className) {
      skipped += 1;
      return;
    }
    rows.push({
      key,
      className,
      ...(parsedColor ? { color: parsedColor } : {}),
      ...(parsedSpeed !== undefined ? { speed: parsedSpeed } : {}),
      ...(nickname ? { nickname } : {}),
    });
  });
  return { rows, skipped };
};

export interface CsvImportResult {
  league: League;
  classesCreated: number;
  rulesAdded: number;
  rulesUpdated: number;
}

export const applyLeagueCsv = (
  league: League,
  rows: readonly CsvRow[]
): CsvImportResult => {
  const classes = league.classes.map((c) => ({ ...c }));
  const rules = [...league.rules];
  let classesCreated = 0;
  let rulesAdded = 0;
  let rulesUpdated = 0;
  for (const row of rows) {
    const className = row.className.trim();
    let leagueClass = classes.find(
      (c) => normalizeLeagueName(c.name) === normalizeLeagueName(className)
    );
    if (!leagueClass) {
      leagueClass = {
        id: newLeagueId(),
        name: className,
        color: row.color ?? LEAGUE_CLASS_DEFAULT_COLOR,
        speed: row.speed ?? nextLeagueClassSpeed(classes),
      };
      classes.push(leagueClass);
      classesCreated += 1;
    } else {
      if (row.color) leagueClass.color = row.color;
      if (row.speed !== undefined) leagueClass.speed = row.speed;
    }
    const key = driverKeyText(row.key);
    const existing = rules.findIndex(
      (rule) =>
        normalizeLeagueName(singleDriverKey(rule) ?? '') ===
        normalizeLeagueName(key)
    );
    if (existing >= 0) {
      const rule = rules[existing];
      rules[existing] = {
        ...rule,
        classId: leagueClass.id,
        ...(row.nickname ? { nickname: row.nickname } : {}),
      };
      rulesUpdated += 1;
    } else {
      rules.push(driverRule(row.key.trim(), leagueClass.id, row.nickname));
      rulesAdded += 1;
    }
  }
  return {
    league: { ...league, classes, rules },
    classesCreated,
    rulesAdded,
    rulesUpdated,
  };
};

export interface CollectedDrivers {
  names: string[];
  alreadyListed: number;
}

export const collectSessionDrivers = (
  drivers: readonly Driver[],
  league: League
): CollectedDrivers => {
  const listed = new Set(
    league.rules
      .map(singleDriverKey)
      .filter((key) => key !== undefined)
      .map(normalizeLeagueName)
  );
  const seen = new Set<string>();
  const names: string[] = [];
  let alreadyListed = 0;
  for (const driver of drivers) {
    if (driver.CarIsPaceCar || driver.IsSpectator) continue;
    // String(): the session reads an all-digit name as a number.
    const name = String(driver.SimUserName ?? driver.UserName ?? '').trim();
    const normalized = normalizeLeagueName(name);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    // A driver rule can name the driver by iRacing ID or car number too.
    const carNumber = String(driver.CarNumber ?? '').trim();
    const userId =
      typeof driver.UserID === 'number' && driver.UserID > 0
        ? String(driver.UserID)
        : undefined;
    // An all-digit name, or one starting with #, would be read back as an
    // iRacing ID or a car number and match another car: such a driver is
    // added by ID, or by car number, instead.
    const byName = parseLeagueDriverKey(name).kind === 'name';
    const listedById =
      (userId !== undefined && listed.has(userId)) ||
      (carNumber !== '' && listed.has(normalizeLeagueName(`#${carNumber}`)));
    if ((byName && listed.has(normalized)) || listedById) {
      alreadyListed += 1;
      continue;
    }
    const key = byName
      ? name
      : (userId ?? (carNumber !== '' ? `#${carNumber}` : undefined));
    if (key !== undefined) names.push(key);
  }
  return { names, alreadyListed };
};

export const addDriverRules = (
  league: League,
  names: readonly string[]
): League => ({
  ...league,
  rules: [...league.rules, ...names.map((name) => driverRule(name))],
});
