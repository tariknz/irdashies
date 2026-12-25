import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { build, type Rollup } from 'vite';

// The language list is made when the app is built, so this builds it. In this
// folder because Vite cannot build in the browser project's environment.
let root: string;
beforeAll(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'irdashies-languages-'));
  await mkdir(path.join(root, 'shared/i18n'), { recursive: true });
  for (const file of ['languages.ts', 'pseudo.ts'])
    await copyFile(
      path.join(import.meta.dirname, '../../shared/i18n', file),
      path.join(root, 'shared/i18n', file)
    );
});
afterAll(() => rm(root, { recursive: true, force: true }));

async function addFolder(code: string, name: string) {
  await mkdir(path.join(root, 'locales', code), { recursive: true });
  await writeFile(
    path.join(root, 'locales', code, 'language.json'),
    JSON.stringify({ name })
  );
}

async function buildChoices(): Promise<string[]> {
  const [{ output }] = (await build({
    root,
    configFile: false,
    logLevel: 'silent',
    mode: 'production',
    build: {
      write: false,
      minify: false,
      lib: { entry: 'shared/i18n/languages.ts', formats: ['es'] },
    },
  })) as Rollup.RollupOutput[];
  const code = Buffer.from(output[0].code).toString('base64');
  const module = await import(
    /* @vite-ignore */ `data:text/javascript;base64,${code}`
  );
  return module.selectableLanguages.map(({ name }: { name: string }) => name);
}

it('offers a new folder without a code change, and no pseudo-language', async () => {
  await addFolder('en', 'English');
  expect(await buildChoices()).toEqual(['English']);
  await addFolder('de', 'Deutsch');
  expect(await buildChoices()).toEqual(['Deutsch', 'English']);
});
