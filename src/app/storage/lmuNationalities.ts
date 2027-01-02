import path from 'node:path';
import logger from '../logger';
import {
  runInBackground,
  type BackgroundJob,
  type BackgroundResult,
} from './backgroundWorker';
import { createDebouncedWrite } from './debouncedAtomicWriter';

/**
 * The nationality of every LMU driver seen, kept between sessions and runs.
 *
 * A saved value stays until LMU gives a different one: an empty answer, a
 * driver leaving or a new session changes nothing. By name, the only handle
 * LMU gives, so two people who share a name share a flag.
 *
 * Seven bytes a driver: 46 bits of a hash of the name and 10 of the country.
 * With 5000 saved, an unknown name matches one about once in 14 billion.
 *
 * The worker reads, sorts and writes the file. It hands the saved drivers
 * over as sorted arrays, so this thread parses nothing and only searches.
 */
const FILE_NAME = 'lmu-nationalities.bin';

/** Over this, the drivers not seen for longest are dropped. 35 KB. */
export const MAX_NATIONALITIES = 5000;

const WRITE_DELAY_MS = 5000;

interface FileRequest {
  filePath: string;
  limit: number;
  /** Drivers to save, last seen at the end. Absent to only read. */
  changes?: { keys: Float64Array; codes: Uint16Array };
}

/** Saved drivers, sorted by key. */
interface NationalityTable {
  keys: Float64Array;
  codes: Uint16Array;
}

const NO_DRIVERS: NationalityTable = {
  keys: new Float64Array(0),
  codes: new Uint16Array(0),
};

/**
 * Reads the file, and with `changes` writes it back with them merged in.
 *
 * The file is an 8-byte header ('LMN', version 1, count) and 7 bytes a
 * driver, last seen at the end. One that is damaged or of another version
 * reads as empty; one that cannot be read at all fails the job instead, so
 * it is never overwritten.
 *
 * Runs in the worker from its own source text: it may not refer to anything
 * outside itself.
 */
const makeFileHandler = (load: (id: string) => unknown) => {
  const fsp = load('node:fs/promises') as typeof import('node:fs/promises');
  const HEADER_BYTES = 8;
  const DRIVER_BYTES = 7;
  const MAGIC = 0x4c4d4e01;

  const read = async (filePath: string): Promise<Map<number, number>> => {
    const drivers = new Map<number, number>();
    let bytes: Buffer;
    try {
      bytes = await fsp.readFile(filePath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return drivers;
      throw error;
    }
    if (bytes.length < HEADER_BYTES || bytes.readUInt32BE(0) !== MAGIC) {
      return drivers;
    }
    const count = bytes.readUInt32BE(4);
    if (bytes.length !== HEADER_BYTES + count * DRIVER_BYTES) return drivers;
    for (let at = HEADER_BYTES; at < bytes.length; at += DRIVER_BYTES) {
      const high = bytes.readUIntBE(at, 6);
      const code = (high % 4) * 256 + bytes[at + 6];
      drivers.set(Math.floor(high / 4), code);
    }
    return drivers;
  };

  const write = async (filePath: string, drivers: [number, number][]) => {
    const bytes = Buffer.alloc(HEADER_BYTES + drivers.length * DRIVER_BYTES);
    bytes.writeUInt32BE(MAGIC, 0);
    bytes.writeUInt32BE(drivers.length, 4);
    let at = HEADER_BYTES;
    for (const [key, code] of drivers) {
      bytes.writeUIntBE(key * 4 + (code >> 8), at, 6);
      bytes[at + 6] = code & 255;
      at += DRIVER_BYTES;
    }
    // Never the file itself: a crash mid-write would lose every driver.
    const temporary = filePath + '.tmp';
    try {
      await fsp.writeFile(temporary, bytes);
      await fsp.rename(temporary, filePath);
    } catch (error) {
      await fsp.unlink(temporary).catch(() => undefined);
      throw error;
    }
  };

  return async ({
    filePath,
    limit,
    changes,
  }: FileRequest): Promise<BackgroundResult<NationalityTable | null>> => {
    const drivers = await read(filePath);
    if (changes) {
      changes.keys.forEach((key, i) => {
        // Set again rather than in place, to move it to the end.
        drivers.delete(key);
        drivers.set(key, changes.codes[i]);
      });
      await write(filePath, [...drivers].slice(-limit));
      return { result: null };
    }
    const sorted = [...drivers].sort((a, b) => a[0] - b[0]);
    const keys = Float64Array.from(sorted, ([key]) => key);
    const codes = Uint16Array.from(sorted, ([, code]) => code);
    return { result: { keys, codes }, transfer: [keys.buffer, codes.buffer] };
  };
};

const fileJob: BackgroundJob<FileRequest, NationalityTable | null> = {
  kind: 'lmu-nationalities',
  source: makeFileHandler.toString(),
  // No fallback in this thread: a flag is not worth holding up telemetry.
};

/**
 * 46 bits of a hash of a driver's name, in any capitals. A `#1234` suffix is
 * part of the name. Saved files depend on it, so it cannot change without a
 * new file version.
 */
export const nationalityKey = (name: string): number => {
  const text = name.trim().toLowerCase();
  let a = 0x811c9dc5;
  let b = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    a = Math.imul(a ^ unit, 0x01000193);
    b = Math.imul(b ^ unit, 0x85ebca6b);
    b ^= b >>> 13;
  }
  a = Math.imul(a ^ (a >>> 15), 0xc2b2ae35);
  a ^= a >>> 13;
  b = Math.imul(b ^ (b >>> 16), 0x27d4eb2f);
  b ^= b >>> 15;
  return (a >>> 0) * 2 ** 14 + (b >>> 18);
};

const LETTER_A = 65;
/** Codes 676 and up: what is not two letters. Append only. */
const SUBDIVISIONS = ['GB-ENG', 'GB-SCT', 'GB-WLS', 'GB-NIR'];

const encodeCountry = (country: string): number | undefined => {
  if (/^[A-Z]{2}$/.test(country)) {
    return (
      (country.charCodeAt(0) - LETTER_A) * 26 +
      (country.charCodeAt(1) - LETTER_A)
    );
  }
  const subdivision = SUBDIVISIONS.indexOf(country);
  return subdivision < 0 ? undefined : 26 * 26 + subdivision;
};

const decodeCountry = (code: number): string | undefined =>
  code < 26 * 26
    ? String.fromCharCode(
        LETTER_A + Math.floor(code / 26),
        LETTER_A + (code % 26)
      )
    : SUBDIVISIONS[code - 26 * 26];

/** Where a driver is in the table, or -1. */
const find = ({ keys }: NationalityTable, key: number): number => {
  let low = 0;
  let high = keys.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (keys[middle] === key) return middle;
    if (keys[middle] < key) low = middle + 1;
    else high = middle - 1;
  }
  return -1;
};

/** Puts a driver last, dropping the first one over the limit. */
const setLast = (drivers: Map<number, number>, key: number, code: number) => {
  drivers.delete(key);
  drivers.set(key, code);
  if (drivers.size > MAX_NATIONALITIES) {
    for (const oldest of drivers.keys()) {
      drivers.delete(oldest);
      break;
    }
  }
};

export interface LmuNationalities {
  /** Reads the file, once. Resolves even when that fails. */
  load(): Promise<void>;
  /** The country saved for a driver. */
  get(name: string): string | undefined;
  /** Takes the countries LMU gives now, by driver name. */
  learn(countries: Readonly<Record<string, string>>): void;
  /** Writes any pending change now, and who was seen last. */
  flush(): Promise<void>;
}

export const createLmuNationalities = (filePath: string): LmuNationalities => {
  let saved = NO_DRIVERS;
  let loading: Promise<void> | undefined;
  /**
   * Drivers `saved` does not have, last seen at the end. Never one of both, so
   * dropping one from here cannot bring an older country back.
   */
  const learned = new Map<number, number>();
  /** Seen since the last write, so the file can keep them in that order. */
  let seen = new Map<number, number>();
  let failureLogged = false;

  const lookUp = (key: number): number | undefined => {
    const at = find(saved, key);
    return at < 0 ? learned.get(key) : saved.codes[at];
  };

  /** Notes a driver as the last one seen, with the country to keep. */
  const keep = (key: number, code: number) => {
    const at = find(saved, key);
    if (at < 0) setLast(learned, key, code);
    else saved.codes[at] = code;
    setLast(seen, key, code);
  };

  const writer = createDebouncedWrite(
    WRITE_DELAY_MS,
    async () => {
      const batch = seen;
      seen = new Map();
      try {
        await runInBackground(fileJob, {
          filePath,
          limit: MAX_NATIONALITIES,
          changes: {
            keys: Float64Array.from(batch.keys()),
            codes: Uint16Array.from(batch.values()),
          },
        });
      } catch (error) {
        // Under what was seen during the attempt, which is newer.
        const newer = seen;
        seen = batch;
        for (const [key, code] of newer) setLast(seen, key, code);
        throw error;
      }
    },
    (error) => {
      if (failureLogged) return;
      failureLogged = true;
      logger.warn('[LmuNationalities] Could not save nationalities', error);
    }
  );

  return {
    load: () =>
      (loading ??= runInBackground(fileJob, {
        filePath,
        limit: MAX_NATIONALITIES,
      }).then(
        (table) => {
          saved = table ?? NO_DRIVERS;
          // What was learned while the file was read is newer than the file.
          for (const [key, code] of learned) {
            const at = find(saved, key);
            if (at < 0) continue;
            saved.codes[at] = code;
            learned.delete(key);
          }
          logger.info(
            `[LmuNationalities] ${saved.keys.length} drivers' nationalities loaded`
          );
        },
        (error: unknown) =>
          logger.warn('[LmuNationalities] Could not read nationalities', error)
      )),

    get(name) {
      const key = nationalityKey(name);
      const code = lookUp(key);
      if (code === undefined) return undefined;
      keep(key, code);
      return decodeCountry(code);
    },

    learn(countries) {
      const answer = new Map<number, number | null>();
      for (const [name, country] of Object.entries(countries)) {
        const code = encodeCountry(country);
        if (code === undefined) continue;
        const key = nationalityKey(name);
        const other = answer.get(key);
        // Two drivers whose names differ only in capitals: neither is saved
        // unless they agree, or one would get the other's flag.
        answer.set(key, other === undefined || other === code ? code : null);
      }
      let changed = false;
      for (const [key, code] of answer) {
        if (code === null) continue;
        if (lookUp(key) !== code) changed = true;
        keep(key, code);
      }
      if (changed) writer.schedule();
    },

    flush() {
      // A lookup alone starts no write, but the order it changes decides who
      // is dropped once the file is full, so it is saved here.
      if (seen.size > 0) writer.schedule();
      return writer.flush();
    },
  };
};

let shared: LmuNationalities | undefined;

/** The app's one store, kept while the simulator comes and goes. */
export const getLmuNationalities = (storageDir: string): LmuNationalities =>
  (shared ??= createLmuNationalities(path.join(storageDir, FILE_NAME)));

export const flushLmuNationalitiesOnShutdown = (): Promise<void> =>
  shared?.flush() ?? Promise.resolve();
