import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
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

it('keeps the other language when the file could not be read at first', async () => {
  // Reading a folder fails like a file another program holds.
  await mkdir(file);
  const preference = await open();
  expect(preference.value).toEqual({ app: null, overlay: null });
  await rm(file, { recursive: true });
  await writeFile(file, '{"app": "de", "overlay": "en"}');

  preference.save({ app: null, overlay: 'de' }, ['overlay']);
  await preference.flush();
  expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({
    app: 'de',
    overlay: 'de',
  });
  expect(preference.value).toEqual({ app: 'de', overlay: 'de' });
});

it('applies what it reads late, with the user change on top', async () => {
  await mkdir(file);
  const recovered = vi.fn();
  const preference = await openLanguagePreference(file, available, recovered);
  await rm(file, { recursive: true });
  await writeFile(file, '{"app": "de", "overlay": "en"}');
  preference.save({ app: null, overlay: 'de' }, ['overlay']);
  await preference.flush();
  expect(recovered).toHaveBeenCalledExactlyOnceWith({
    app: 'de',
    overlay: 'de',
  });
});

it.each([
  ['removed', undefined],
  ['damaged', '{"app": '],
])('saves the change when the unread file was %s since', async (_, content) => {
  await mkdir(file);
  const preference = await open();
  await rm(file, { recursive: true });
  if (content !== undefined) await writeFile(file, content);
  preference.save({ app: 'de', overlay: null }, ['app']);
  await preference.flush();
  expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({
    app: 'de',
    overlay: null,
  });
});

it('tries the unread file again on quit', async () => {
  await mkdir(file);
  const preference = await open();
  preference.save({ app: null, overlay: 'de' }, ['overlay']);
  // The save tried and failed: the folder is still there.
  await vi.waitFor(() => expect(logger.warn).toHaveBeenCalledTimes(2));
  await rm(file, { recursive: true });
  await writeFile(file, '{"app": "de", "overlay": null}');
  await preference.flush();
  expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({
    app: 'de',
    overlay: 'de',
  });
});

it('does not save over a file it still cannot read', async () => {
  await mkdir(file);
  const preference = await open();
  preference.save({ app: 'de', overlay: null }, ['app']);
  await preference.flush();
  expect(await readdir(file)).toEqual([]);
  expect(preference.value).toEqual({ app: 'de', overlay: null });
});

it('says when a save fails, and when one works again', async () => {
  const saveFailed = vi.fn();
  const preference = await openLanguagePreference(
    file,
    available,
    undefined,
    saveFailed
  );
  // A folder where the file goes makes the write fail.
  await mkdir(file);
  preference.save({ app: 'de', overlay: null });
  await preference.flush();
  expect(saveFailed).toHaveBeenLastCalledWith(true);
  await rm(file, { recursive: true });
  preference.save({ app: 'de', overlay: 'en' });
  await preference.flush();
  expect(saveFailed).toHaveBeenLastCalledWith(false);
  expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({
    app: 'de',
    overlay: 'en',
  });
});

it('says a change is not saved while the file still cannot be read', async () => {
  await mkdir(file);
  const saveFailed = vi.fn();
  const preference = await openLanguagePreference(
    file,
    available,
    undefined,
    saveFailed
  );
  preference.save({ app: 'de', overlay: null }, ['app']);
  await preference.flush();
  expect(saveFailed).toHaveBeenCalledWith(true);
});
