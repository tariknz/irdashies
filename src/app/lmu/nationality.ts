/**
 * Normalises whatever a source calls a nationality into the ISO 3166-1
 * alpha-2 code the flag renderer wants.
 *
 * The sources do not agree. LMU's own `/rest/multiplayer/teams` answers with
 * alpha-2 ("GB", "DE") -- every online recording so far does -- while the
 * rating service's profiles carry alpha-2 in some records and alpha-3 in
 * others. So rather than guess at the source, both are accepted and anything
 * unrecognised is dropped. A wrong flag is worse than no flag.
 *
 * Pure and dependency-free so it can be tested without a network or a sim.
 */

/**
 * ISO 3166-1 alpha-3 to alpha-2, for the countries that actually turn up in
 * sim racing. An alpha-3 outside this map yields no flag rather than a guess:
 * the first two letters of an alpha-3 code are frequently a *different*
 * country (DEU is Germany, DE is Germany, but DNK is Denmark and DN is
 * nothing, while ARE is the UAE and AR is Argentina).
 */
const ALPHA3_TO_ALPHA2: Record<string, string> = {
  ARE: 'AE',
  ARG: 'AR',
  AUS: 'AU',
  AUT: 'AT',
  BEL: 'BE',
  BGR: 'BG',
  BLR: 'BY',
  BRA: 'BR',
  CAN: 'CA',
  CHE: 'CH',
  CHL: 'CL',
  CHN: 'CN',
  COL: 'CO',
  CRI: 'CR',
  CYP: 'CY',
  CZE: 'CZ',
  DEU: 'DE',
  DNK: 'DK',
  DOM: 'DO',
  ECU: 'EC',
  EGY: 'EG',
  ESP: 'ES',
  EST: 'EE',
  FIN: 'FI',
  FRA: 'FR',
  GBR: 'GB',
  GRC: 'GR',
  GTM: 'GT',
  HKG: 'HK',
  HRV: 'HR',
  HUN: 'HU',
  IDN: 'ID',
  IND: 'IN',
  IRL: 'IE',
  ISL: 'IS',
  ISR: 'IL',
  ITA: 'IT',
  JPN: 'JP',
  KOR: 'KR',
  KWT: 'KW',
  LTU: 'LT',
  LUX: 'LU',
  LVA: 'LV',
  MAC: 'MO',
  MAR: 'MA',
  MCO: 'MC',
  MEX: 'MX',
  MYS: 'MY',
  NLD: 'NL',
  NOR: 'NO',
  NZL: 'NZ',
  PAN: 'PA',
  PER: 'PE',
  PHL: 'PH',
  POL: 'PL',
  PRI: 'PR',
  PRT: 'PT',
  PRY: 'PY',
  QAT: 'QA',
  ROU: 'RO',
  RUS: 'RU',
  SAU: 'SA',
  SGP: 'SG',
  SRB: 'RS',
  SVK: 'SK',
  SVN: 'SI',
  SWE: 'SE',
  THA: 'TH',
  TUR: 'TR',
  TWN: 'TW',
  UKR: 'UA',
  URY: 'UY',
  USA: 'US',
  VEN: 'VE',
  VNM: 'VN',
  ZAF: 'ZA',
};

/**
 * The home nations, which the flag renderer supports as subdivision codes and
 * which drivers from the UK overwhelmingly prefer to GB.
 */
const SUBDIVISIONS: Record<string, string> = {
  ENG: 'GB-ENG',
  SCT: 'GB-SCT',
  WLS: 'GB-WLS',
  NIR: 'GB-NIR',
};

/**
 * Returns an upper-case alpha-2 (or a `GB-XXX` subdivision), or undefined.
 *
 * Accepts any alpha-2 but `UN` as-is without validating it against a list: the
 * alpha-2 space is dense, the renderer degrades to no flag on an unknown class,
 * and maintaining a second 250-entry table to catch typos is not worth it.
 */
export function normaliseNationality(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const code = value.trim().toUpperCase();
  if (!/^[A-Z]{2,3}$/.test(code)) return undefined;
  // The United Nations flag, which LMU uses for an account with none set.
  if (code === 'UN') return undefined;
  if (code.length === 2) return code;
  return SUBDIVISIONS[code] ?? ALPHA3_TO_ALPHA2[code];
}

/** A driver the teams payload names but gives no usable country for. */
export interface UnknownNationality {
  name: string;
  /** What the sim sent, trimmed; '' when it sent nothing or no string. */
  nationality: string;
}

export interface TeamNationalities {
  /** Flag code by driver name. */
  found: Map<string, string>;
  /**
   * Badge identifier by driver name, from the same payload's `badge` field.
   * Every connected driver the server knows a badge for carries one, which
   * makes this a local source for the badge column with no service involved.
   */
  badges: Map<string, string>;
  /**
   * True when at least one driver entry carried a `badge` field, so an empty
   * map is an explicit removal rather than a payload without badge data.
   */
  badgesReported: boolean;
  /** Drivers left without a flag, so the log can say why. */
  unknown: UnknownNationality[];
}

/**
 * The server's administrator account, which the payload lists beside the
 * drivers.
 *
 * Roles `["Admin"]`, no team, never connected, and no nationality -- in
 * every online recording so far, the one entry without a flag. It drives no
 * car, so it is neither a flag nor a missing one. Drivers carry
 * `["Driver","Owner"]` or `null`, so an admin who also drives keeps their
 * entry.
 */
const isAdminEntry = (entry: Record<string, unknown>): boolean => {
  const roles = entry.roles;
  return (
    Array.isArray(roles) && roles.includes('Admin') && !roles.includes('Driver')
  );
};

/**
 * Nationalities and badges from LMU's own `/rest/multiplayer/teams`, keyed
 * by driver name, with the drivers it could not place.
 *
 * The sim reports a nationality for every entry in a multiplayer session, so
 * a flag can be shown with no external service involved at all. Keyed by name
 * because that endpoint carries neither a car index nor a Steam ID.
 *
 * Shape: `{ "drivers": { "<name>": { "nationality": "FR", "roles": [...] } } }`
 *
 * The server's admin entry is skipped; see `isAdminEntry`.
 *
 * Never throws, per the parser contract in `lmu/rest/tasks.ts`: an
 * unrecognised payload yields empty results and the caller keeps what it had.
 */
export function readTeamNationalities(payload: unknown): TeamNationalities {
  const found = new Map<string, string>();
  const badges = new Map<string, string>();
  let badgesReported = false;
  const unknown: UnknownNationality[] = [];
  if (!payload || typeof payload !== 'object')
    return { found, badges, badgesReported, unknown };
  const drivers = (payload as Record<string, unknown>).drivers;
  if (!drivers || typeof drivers !== 'object')
    return { found, badges, badgesReported, unknown };
  for (const [name, entry] of Object.entries(drivers)) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    if (isAdminEntry(record)) continue;
    const badge = record.badge;
    if ('badge' in record) badgesReported = true;
    if (typeof badge === 'string') {
      const id = badge.trim();
      // LMU uses the literal "none" for a driver with no badge -- every
      // driver in an online practice session carries it. Stored, it would
      // look like a badge id the sprite sheet cannot draw.
      if (id.length > 0 && id.toLowerCase() !== 'none') {
        badges.set(name, id);
      }
    }
    const raw = record.nationality;
    const code = normaliseNationality(raw);
    if (code) found.set(name, code);
    else {
      unknown.push({
        name,
        nationality: typeof raw === 'string' ? raw.trim() : '',
      });
    }
  }
  return { found, badges, badgesReported, unknown };
}
