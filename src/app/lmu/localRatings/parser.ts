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
 *   -- the latter naming both parties, so one report marks two drivers.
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
  /** Contact reports naming this driver, including reports they filed. */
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
const LAP_ENTRY = /<Lap num=/g;

/**
 * `Name(12) reported contact (192.03) with another vehicle Name(34)`.
 *
 * Names are taken verbatim up to their parenthesised car number; a name
 * containing parentheses would cut short, which costs that driver one
 * uncounted contact rather than anything worse.
 */
const CONTACT =
  /([^<>()]+?)\((\d+)\) reported contact \(([\d.]+)\) with another vehicle ([^<>()]+?)\((\d+)\)/g;

const TRACK_LIMITS =
  /<TrackLimits Driver="([^"]*)"[^>]*CurrentPoints="([\d.]+)"/g;

const asInt = (value: string | undefined): number | undefined =>
  value === undefined ? undefined : Number.parseInt(value, 10);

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

  const contacts = new Map<string, number>();
  for (const match of section.matchAll(CONTACT)) {
    // Both names count: a report is evidence about two drivers' race.
    for (const name of [match[1], match[4]]) {
      const key = canonicalDriverName(name);
      if (key) contacts.set(key, (contacts.get(key) ?? 0) + 1);
    }
  }

  const trackLimitPoints = new Map<string, number>();
  for (const match of section.matchAll(TRACK_LIMITS)) {
    const key = canonicalDriverName(match[1] ?? '');
    const points = Number.parseFloat(match[2] ?? '');
    if (key && Number.isFinite(points)) {
      trackLimitPoints.set(key, (trackLimitPoints.get(key) ?? 0) + points);
    }
  }

  const parsed: (Omit<LmuRaceDriver, 'classSize'> & { className: string })[] =
    [];
  const classCounts = new Map<string, number>();
  for (const block of section.split(DRIVER_SPLIT).slice(1)) {
    const name = canonicalDriverName(NAME.exec(block)?.[1] ?? '');
    if (!name) continue;
    const className = CAR_CLASS.exec(block)?.[1] ?? '';
    classCounts.set(className, (classCounts.get(className) ?? 0) + 1);
    const dnf = (FINISH_STATUS.exec(block)?.[1] ?? '').trim() === 'DNF';
    parsed.push({
      name,
      className,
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
