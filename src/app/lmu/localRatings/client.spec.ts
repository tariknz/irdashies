import * as fsp from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../logger', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const fsGate = vi.hoisted(() => ({
  path: undefined as string | undefined,
  reads: 0,
  gate: undefined as Promise<void> | undefined,
}));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    readFile: (async (...args: Parameters<typeof actual.readFile>) => {
      if (fsGate.path !== undefined && args[0] === fsGate.path) {
        fsGate.reads += 1;
        await fsGate.gate;
      }
      return actual.readFile(...args);
    }) as typeof actual.readFile,
  };
});

import {
  createLmuLocalRatingClient,
  type LmuLocalRatingClient,
} from './client';
import { createLmuLocalRatingStore, storageKey } from './store';

/**
 * The whole client over real temporary files: the results directory is
 * injected, the history directory is real, and the races in it are written
 * the way the scan will find them. Only Steam discovery and the clock are
 * kept out, exactly as the client's options allow.
 */

let resultsDir: string;
let storageDir: string;
let clock = 1_000_000;
const now = () => clock;

beforeEach(async () => {
  clock = 1_000_000;
  resultsDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'irdashies-results-'));
  storageDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'irdashies-history-'));
});

afterEach(async () => {
  await fsp.rm(resultsDir, { recursive: true, force: true });
  await fsp.rm(storageDir, { recursive: true, force: true });
});

const raceFile = (body: string) => `<?xml version="1.0" encoding="utf-8"?>
<rFactorXML version="1.0">
<RaceResults>
<Setting>Multiplayer</Setting>
<Race>
<Stream></Stream>
${body}
</Race>
</RaceResults>
</rFactorXML>`;

const driverBlock = (name: string, classPosition: number, isPlayer = false) => {
  const laps = Array.from(
    { length: 30 },
    (_, index) => `<Lap num="${index + 1}" p="105" et="${index * 90}"/>`
  ).join('');
  return `<Driver>
<Name>${name}</Name>
<Connected>1</Connected>
<CarClass>LMP2_ELMS</CarClass>
${isPlayer ? '<isPlayer>1</isPlayer>' : ''}
<ClassPosition>${classPosition}</ClassPosition>
<FinishStatus>None</FinishStatus>
${laps}
</Driver>`;
};

/**
 * Writes a race whose other entrant is a fixed pacesetter, so the driver's
 * percentile within the two-car class is known.
 */
const writeRace = (fileName: string, driver: string, classPosition: number) => {
  const body = [
    driverBlock('Pace Setter#1', classPosition === 1 ? 2 : 1),
    driverBlock(driver, classPosition, true),
  ].join('\n');
  return fsp.writeFile(path.join(resultsDir, fileName), raceFile(body), 'utf8');
};

const makeClient = (onResolved?: () => void) =>
  createLmuLocalRatingClient({
    storageDir,
    resultsDir,
    onResolved,
    now,
    // No gate by default: a spec's request() may scan at once.
    scanMinIntervalMs: 0,
  });

describe('local rating client', () => {
  it('estimates a rating from the races already on disk', async () => {
    await writeRace('r1.xml', 'Alma#1234', 1);
    await writeRace('r2.xml', 'Alma#1234', 1);
    await writeRace('r3.xml', 'Alma#1234', 2);

    const client: LmuLocalRatingClient = makeClient();
    await client.load();

    await vi.waitFor(() => expect(client.get('Alma#1234')).toBeDefined());
    const rating = client.get('Alma#1234');
    // Percentiles 1, 1, 0 over a two-car class: mean 2/3, raw bucket 8,
    // less the half-bucket calibration: bucket 7, Gold 2.
    expect(rating?.driverRank).toBe('Gold');
    expect(rating?.driverTier).toBe(2);
    expect(rating?.driverProgress).toBeGreaterThanOrEqual(0);
    expect(rating?.driverProgress).toBeLessThan(100);
    expect(rating?.safetyRank).toBe('Platinum');
  });

  it('remembers the player and leaves jokered races out of the estimate', async () => {
    await writeRace('r1.xml', 'Alma#1234', 1);
    await writeRace('r2.xml', 'Alma#1234', 1);
    await writeRace('r3.xml', 'Alma#1234', 1);

    const store = createLmuLocalRatingStore(storageDir);
    const client = createLmuLocalRatingClient({
      storageDir,
      store,
      resultsDir,
      now,
      scanMinIntervalMs: 0,
    });
    await client.load();

    await vi.waitFor(() => expect(client.get('Alma#1234')).toBeDefined());
    expect(store.playerKey()).toBe(storageKey('Alma#1234'));

    const at = store.playerOutcomes()?.[0]?.at;
    expect(at).toBeDefined();
    store.setJoker(at as number, true);
    // Two races left is below MIN_RACES, so the joker empties the estimate.
    expect(client.get('Alma#1234')).toBeUndefined();

    store.setJoker(at as number, false);
    expect(client.get('Alma#1234')).toBeDefined();
  });

  it('keeps other drivers rated when the player marks a joker', async () => {
    await writeRace('r1.xml', 'Alma#1234', 1);
    await writeRace('r2.xml', 'Alma#1234', 1);
    await writeRace('r3.xml', 'Alma#1234', 1);

    const store = createLmuLocalRatingStore(storageDir);
    const client = createLmuLocalRatingClient({
      storageDir,
      store,
      resultsDir,
      now,
      scanMinIntervalMs: 0,
    });
    await client.load();
    await vi.waitFor(() => {
      expect(client.get('Alma#1234')).toBeDefined();
      expect(client.get('Pace Setter#1')).toBeDefined();
    });

    const at = store.playerOutcomes()?.[0]?.at;
    store.setJoker(at as number, true);
    expect(client.get('Alma#1234')).toBeUndefined();
    expect(client.get('Pace Setter#1')).toBeDefined();
  });

  it('does not start another scan while the startup backfill is running', async () => {
    await writeRace('r1.xml', 'Alma#1234', 1);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    fsGate.path = path.join(resultsDir, 'r1.xml');
    fsGate.reads = 0;
    fsGate.gate = gate;
    let clockNow = 1_000_000;
    const store = createLmuLocalRatingStore(storageDir);
    const client = createLmuLocalRatingClient({
      storageDir,
      store,
      resultsDir,
      now: () => clockNow,
      scanMinIntervalMs: 30_000,
    });

    try {
      await client.load();
      await vi.waitFor(() => expect(fsGate.reads).toBe(1));
      clockNow += 30_001;
      client.request(['Alma#1234']);
      await new Promise((resolve) => setTimeout(resolve, 25));
      expect(fsGate.reads).toBe(1);

      release();
      await vi.waitFor(() =>
        expect(store.outcomes('Alma#1234')).toHaveLength(1)
      );
      await new Promise((resolve) => setTimeout(resolve, 25));
      expect(store.outcomes('Alma#1234')).toHaveLength(1);
    } finally {
      release();
      fsGate.path = undefined;
      fsGate.gate = undefined;
    }
  });

  it('joins on the trimmed name the live standings spell', async () => {
    await writeRace('r1.xml', 'Alma#1234', 1);
    await writeRace('r2.xml', 'Alma#1234', 1);
    await writeRace('r3.xml', 'Alma#1234', 1);

    const client = makeClient();
    await client.load();

    await vi.waitFor(() => expect(client.get('Alma#1234')).toBeDefined());
    expect(client.get('  Alma#1234 ')).toBeDefined();
  });

  it('stays silent for a driver below the minimum race count', async () => {
    const onResolved = vi.fn();
    await writeRace('r1.xml', 'Once#999', 1);

    const client = makeClient(onResolved);
    await client.load();

    // onResolved proves the scan folded the race in; the driver with one
    // race to their name proves the model stayed quiet anyway.
    await vi.waitFor(() => expect(onResolved).toHaveBeenCalled());
    expect(client.get('Once#999')).toBeUndefined();
  });

  it('fires onResolved when a scan folds something in', async () => {
    await writeRace('r1.xml', 'Alma#1234', 1);
    await writeRace('r2.xml', 'Alma#1234', 1);
    await writeRace('r3.xml', 'Alma#1234', 1);
    const onResolved = vi.fn();

    const client = makeClient(onResolved);
    await client.load();

    await vi.waitFor(() => expect(onResolved).toHaveBeenCalled());
  });

  it('picks up a race written after the first scan, once the gate opens', async () => {
    let clockNow = 1_000_000;
    const steppedNow = () => clockNow;
    const onResolved = vi.fn();
    await writeRace('r1.xml', 'Alma#1234', 1);
    await writeRace('r2.xml', 'Alma#1234', 1);

    const client = createLmuLocalRatingClient({
      storageDir,
      resultsDir,
      onResolved,
      now: steppedNow,
      scanMinIntervalMs: 30_000,
    });
    await client.load();
    // The initial scan folds both races.
    await vi.waitFor(() => expect(onResolved).toHaveBeenCalled());
    // Two races is below the minimum, so the model is still silent.
    expect(client.get('Alma#1234')).toBeUndefined();

    await writeRace('r3.xml', 'Alma#1234', 1);

    // Inside the interval the gate holds and no scan starts.
    client.request(['Alma#1234']);
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(client.get('Alma#1234')).toBeUndefined();

    // Past it, one request is enough to fold the new race in.
    clockNow += 30_001;
    client.request(['Alma#1234']);
    await vi.waitFor(() => expect(client.get('Alma#1234')).toBeDefined());
    expect(client.get('Alma#1234')?.driverRank).toBe('Platinum');
  });

  it('reset is a no-op: history belongs to the disk, not the session', async () => {
    await writeRace('r1.xml', 'Alma#1234', 1);
    await writeRace('r2.xml', 'Alma#1234', 1);
    await writeRace('r3.xml', 'Alma#1234', 1);

    const client = makeClient();
    await client.load();
    await vi.waitFor(() => expect(client.get('Alma#1234')).toBeDefined());

    client.reset();
    expect(client.get('Alma#1234')).toBeDefined();
  });

  it('answers nothing when the results directory cannot be read', async () => {
    const client = createLmuLocalRatingClient({
      storageDir,
      resultsDir: path.join(resultsDir, 'no-such-directory'),
      now,
    });
    await client.load();
    client.request(['Alma#1234']);
    expect(client.get('Alma#1234')).toBeUndefined();
  });
});
