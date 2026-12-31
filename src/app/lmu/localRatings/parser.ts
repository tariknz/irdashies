/**
 * The name an estimated rating joins by: trimmed, with the `#1234`
 * discriminator kept, exactly as the live standings spell it. Applied to
 * the names read from a results file and to the names the session loop asks
 * about, so the join needs no second spelling to keep in step.
 */
export const canonicalDriverName = (name: string): string => name.trim();

/**
 * Reads one of LMU's session results XMLs, as written under
 * `UserData/Log/Results` when a session ends.
 *
 * Same hard rule as raceos/parse.ts and lmu/rest/tasks.ts: **a parser never
 * throws.** It returns undefined for anything it does not recognise and the
 * caller keeps whatever it had. These files are written by the sim's own
 * serializer, but a format change between versions -- or a file caught mid-write
 * -- must cost one unreadable race, not a dead scan loop.
 *
 * The shape, from a 1.50 race file (`2026_12_31_*.xml`):
 *
 * - `<Setting>Multiplayer</Setting>` in the header; offline files say
 *   something else and are skipped, having no online rank to estimate.
 * - A `<Race>...</Race>` section holding a `<Stream>` of events and one
 *   `<Driver>` block per entry. Practice and qualification files carry their
 *   own sections instead; only races are estimated, so those are skipped too.
 * - Per driver: `<Name>` (with the `#1234` discriminator where the player has
 *   one, exactly as the live standings spell it), `<CarClass>`,
 *   `<ClassPosition>`, `<FinishStatus>` and the driven `<Lap num=` entries.
 * - Per event: `<TrackLimits Driver="..." CurrentPoints="...">` and
 *   `<Incident>Name(car) reported contact (x) with another vehicle Name(car)>`
 *   -- the latter naming both parties, with the reports of one collision
 *   collapsed into a single contact episode per driver.
 *
 * Driver names are canonicalised on the way out -- see
 * `canonicalDriverName` above -- so the estimate joins the standings without
 * a second spelling to keep in step.
 */

export interface LmuRaceDriver {
  name: string;
  /** Drivers in the same `<CarClass>`, this one included. */
  classSize: number;
  /** 1-based; undefined for a DNF, whose finish carries no skill signal. */
  classPosition?: number;
  /** True for the local player's own entry in this results file. */
  isPlayer: boolean;
  /** Contact episodes this driver was involved in. */
  contacts: number;
  /** Track-limit points accumulated over the race. */
  trackLimitPoints: number;
  /** Laps recorded for this driver in the race. */
  laps: number;
}

export interface LmuRace {
  drivers: readonly LmuRaceDriver[];
}

const RACE_SECTION = /<Race(?:\s[^>]*)?>([\s\S]*?)<\/Race>/;

const DRIVER_SPLIT = '<Driver>';
const NAME = /<Name>([^<]*)<\/Name>/;
const CAR_CLASS = /<CarClass>([^<]*)<\/CarClass>/;
const CLASS_POSITION = /<ClassPosition>(\d+)<\/ClassPosition>/;
const FINISH_STATUS = /<FinishStatus>([^<]*)<\/FinishStatus>/;
const IS_PLAYER = /<isPlayer>1<\/isPlayer>/;
const LAP_ENTRY = /<Lap num=/g;

/**
 * `<Incident et="1601.3">Martin Luba(44) reported contact (22.93) with another vehicle Ana diazpro(42)</Incident>`.
 *
 * Names are taken verbatim up to their parenthesised car number; a name
 * containing parentheses would cut short, which costs that driver one
 * uncounted contact rather than anything worse. The `et` is kept so the
 * burst of reports one collision produces can be collapsed into a single
 * contact episode.
 */
const INCIDENT =
  /<Incident et="([\d.]+)">([^<>()]+?)\(\d+\) reported contact \([^)]*\) with another vehicle ([^<>()]+?)\(\d+\)<\/Incident>/g;

/**
 * Reports about the same collision -- each driver filing once and a single
 * side sometimes filing several times within a second or two -- are grouped
 * into one contact episode. Two collisions between the same pair further
 * apart than this stay separate.
 */
const CONTACT_EPISODE_SECONDS = 5;

const TRACK_LIMITS =
  /<TrackLimits Driver="([^"]*)"[^>]*CurrentPoints="([\d.]+)"/g;

const XML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

/** Decodes the XML entities a serializer escapes in names and attributes. */
const decodeXmlEntities = (value: string): string =>
  value.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (raw, entity: string) => {
    if (entity.startsWith('#')) {
      const hex = entity[1]?.toLowerCase() === 'x';
      const code = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
      if (!Number.isInteger(code) || code < 0 || code > 0x10ffff) return raw;
      if (code >= 0xd800 && code <= 0xdfff) return raw;
      return String.fromCodePoint(code);
    }
    return XML_ENTITIES[entity] ?? raw;
  });

const asInt = (value: string | undefined): number | undefined =>
  value === undefined ? undefined : Number.parseInt(value, 10);

/**
 * Contact episodes per driver, from the race section's incident lines.
 *
 * A contact is one thing that happened to two drivers: both report it, and
 * one report often repeats within the same second. Counting incident lines
 * therefore counted one collision several times over -- and once per driver
 * per report -- which made a single touch look like a disaster. Here a
 * collision is one episode for each driver involved, however many reports
 * it generated.
 */
const countContactEpisodes = (section: string): Map<string, number> => {
  const byPair = new Map<string, { at: number; names: [string, string] }[]>();
  for (const match of section.matchAll(INCIDENT)) {
    const at = Number.parseFloat(match[1] ?? '');
    const first = canonicalDriverName(decodeXmlEntities(match[2] ?? ''));
    const second = canonicalDriverName(decodeXmlEntities(match[3] ?? ''));
    if (!first || !second || !Number.isFinite(at)) continue;
    // Undirected pair, so both drivers' reports land in the same bucket.
    const [a, b] = first < second ? [first, second] : [second, first];
    const key = `${a}\u0000${b}`;
    const entries = byPair.get(key) ?? [];
    entries.push({ at, names: [a, b] });
    byPair.set(key, entries);
  }

  const episodes = new Map<string, number>();
  for (const entries of byPair.values()) {
    entries.sort((left, right) => left.at - right.at);
    let lastAt = Number.NEGATIVE_INFINITY;
    for (const entry of entries) {
      if (entry.at - lastAt > CONTACT_EPISODE_SECONDS) {
        for (const name of entry.names) {
          episodes.set(name, (episodes.get(name) ?? 0) + 1);
        }
      }
      lastAt = entry.at;
    }
  }
  return episodes;
};

/**
 * One results XML to its race, or undefined.
 *
 * Undefined -- never a throw -- when the file is not a multiplayer race or
 * reads as something this parser does not recognise.
 */
export function parseLmuResultsXml(text: string): LmuRace | undefined {
  if (!text.includes('<Setting>Multiplayer</Setting>')) return undefined;
  const race = RACE_SECTION.exec(text);
  if (!race) return undefined;
  const section = race[1];

  const contacts = countContactEpisodes(section);

  const trackLimitPoints = new Map<string, number>();
  for (const match of section.matchAll(TRACK_LIMITS)) {
    const key = canonicalDriverName(decodeXmlEntities(match[1] ?? ''));
    const points = Number.parseFloat(match[2] ?? '');
    if (key && Number.isFinite(points)) {
      trackLimitPoints.set(key, (trackLimitPoints.get(key) ?? 0) + points);
    }
  }

  const parsed: (Omit<LmuRaceDriver, 'classSize'> & { className: string })[] =
    [];
  const classCounts = new Map<string, number>();
  for (const block of section.split(DRIVER_SPLIT).slice(1)) {
    const name = canonicalDriverName(
      decodeXmlEntities(NAME.exec(block)?.[1] ?? '')
    );
    if (!name) continue;
    const className = CAR_CLASS.exec(block)?.[1] ?? '';
    classCounts.set(className, (classCounts.get(className) ?? 0) + 1);
    const dnf = (FINISH_STATUS.exec(block)?.[1] ?? '').trim() === 'DNF';
    parsed.push({
      name,
      className,
      isPlayer: IS_PLAYER.test(block),
      classPosition: dnf ? undefined : asInt(CLASS_POSITION.exec(block)?.[1]),
      contacts: contacts.get(name) ?? 0,
      trackLimitPoints: trackLimitPoints.get(name) ?? 0,
      laps: (block.match(LAP_ENTRY) ?? []).length,
    });
  }
  if (parsed.length === 0) return undefined;

  // A driver's class size is only known once every driver has been read, so
  // it is attached in a second pass over the same parsed list.
  const drivers = parsed.map(({ className, ...driver }) => ({
    ...driver,
    classSize: classCounts.get(className) ?? 1,
  }));
  return { drivers };
}
