import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('../logger', () => ({ default: { warn: vi.fn() } }));
import logger from '../logger';
import { openLanguagePreference } from './languagePreference';

let directory: string;
let file: string;
const available = (language: string) => ['en', 'de'].includes(language);
const open = () => openLanguagePreference(file, available);

beforeEach(async () => {
  vi.clearAllMocks();
  directory = await mkdtemp(path.join(os.tmpdir(), 'irdashies-language-'));
  file = path.join(directory, 'language.json');
});
afterEach(() => rm(directory, { recursive: true, force: true }));

it('is automatic without a file, and writes nothing', async () => {
  const preference = await open();
  expect(preference.value).toEqual({ app: null, overlay: null });
  await preference.flush();
  expect(await readdir(directory)).toEqual([]);
  expect(logger.warn).not.toHaveBeenCalled();
});

it('saves on flush, once for several quick changes, and reads it back', async () => {
  const preference = await open();
  preference.save({ app: 'en', overlay: null });
  preference.save({ app: 'de', overlay: 'en' });
  expect(await readdir(directory)).toEqual([]);
  await preference.flush();
  expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({
    app: 'de',
    overlay: 'en',
  });
  expect(await readdir(directory)).toEqual(['language.json']);
  expect((await open()).value).toEqual({ app: 'de', overlay: 'en' });
});

it.each(['{"app": "de"', '', 'null', '[]', '"de"', '{"app": 4}'])(
  'falls back to automatic for a damaged file: %s',
  async (content) => {
    await writeFile(file, content);
    expect((await open()).value).toEqual({ app: null, overlay: null });
  }
);

it('drops only the language that is no longer available', async () => {
  await writeFile(file, '{"app": "xx", "overlay": "de"}');
  expect((await open()).value).toEqual({ app: null, overlay: 'de' });
});

it('does not log the path of a file it cannot read', async () => {
  file = directory;
  expect((await open()).value).toEqual({ app: null, overlay: null });
  expect(JSON.stringify(vi.mocked(logger.warn).mock.calls)).not.toContain(
    path.basename(path.dirname(directory))
  );
});
