import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { openPersonalBestDatabase } from './personalBestLapTimes';

let directory: string;
let file: string;

beforeEach(async () => {
  directory = await fs.mkdtemp(path.join(tmpdir(), 'irdashies-personal-best-'));
  file = path.join(directory, 'personalBestLapTimes.json');
});

afterEach(async () => {
  await fs.rm(directory, { recursive: true, force: true });
});

it('keeps the fastest simultaneous time and existing entries across restarts', async () => {
  await fs.writeFile(
    file,
    JSON.stringify({ version: 1, bests: { '1:GT': 90 } })
  );
  const database = openPersonalBestDatabase(file);
  await Promise.all([
    database.setPersonalBest(2, 'GT', 83),
    database.setPersonalBest(2, 'GT', 82),
    database.setPersonalBest(2, 'GT', 84),
  ]);
  const reopened = openPersonalBestDatabase(file);
  expect(await reopened.getPersonalBest(1, 'GT')).toBe(90);
  expect(await reopened.getPersonalBest(2, 'GT')).toBe(82);
});

it('can retry the same time after the destination becomes writable', async () => {
  const database = openPersonalBestDatabase(file);
  await database.flush();
  await fs.mkdir(file);
  await expect(database.setPersonalBest(1, 'GT', 82)).rejects.toThrow();
  expect(await database.getPersonalBest(1, 'GT')).toBeNull();
  await fs.rmdir(file);
  await database.setPersonalBest(1, 'GT', 82);
  expect(await openPersonalBestDatabase(file).getPersonalBest(1, 'GT')).toBe(
    82
  );
});
