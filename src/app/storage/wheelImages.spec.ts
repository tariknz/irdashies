import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getWheelImageAsDataUrl,
  migrateLegacyWheelImages,
  saveWheelImage,
} from './wheelImages';

const state = vi.hoisted(() => ({ userData: '' }));
vi.mock('electron', () => ({ app: { getPath: () => state.userData } }));

const encoded =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jD1sAAAAASUVORK5CYII=';
const png = Buffer.from(encoded, 'base64');
const directory = () => join(state.userData, 'steering-wheels');

beforeEach(async () => {
  state.userData = await mkdtemp(join(tmpdir(), 'irdashies-wheel-'));
});

afterEach(async () => {
  await rm(state.userData, { recursive: true, force: true });
});

describe('steering wheel assets', () => {
  it('publishes concurrent identical uploads to one file and returns its filename', async () => {
    const [filename, duplicate] = await Promise.all([
      saveWheelImage(png),
      saveWheelImage(png),
    ]);
    expect(filename).toMatch(/^steering-wheel-[a-f0-9]{64}\.png$/);
    expect(duplicate).toBe(filename);
    expect(await readdir(directory())).toEqual([filename]);
    expect(await readFile(join(directory(), filename))).toEqual(png);
    expect(await getWheelImageAsDataUrl(filename)).toBe(
      `data:image/png;base64,${encoded}`
    );
  });

  it('rejects invalid uploads, missing files, and invalid asset references', async () => {
    const oversized = Buffer.from(png);
    oversized.writeUInt32BE(513, 16);
    await expect(saveWheelImage(oversized)).rejects.toThrow(
      'Invalid steering wheel PNG'
    );
    await expect(saveWheelImage('not bytes')).rejects.toThrow(
      'Invalid steering wheel PNG'
    );
    const filename = await saveWheelImage(png);
    expect(await getWheelImageAsDataUrl(`../${filename}`)).toBeNull();
    expect(
      await getWheelImageAsDataUrl(`data:image/png;base64,${encoded}`)
    ).toBeNull();
    await writeFile(join(directory(), filename), 'invalid');
    expect(await getWheelImageAsDataUrl(filename)).toBeNull();
    await rm(join(directory(), filename));
    expect(await getWheelImageAsDataUrl(filename)).toBeNull();
  });

  it('moves earlier wheel uploads without changing their saved filenames', async () => {
    const filename = await saveWheelImage(png);
    const legacyDirectory = join(state.userData, 'frontend', 'assets', 'img');
    await mkdir(legacyDirectory, { recursive: true });
    await rename(join(directory(), filename), join(legacyDirectory, filename));
    await writeFile(join(legacyDirectory, 'custom-cover.png'), png);

    await migrateLegacyWheelImages();
    await migrateLegacyWheelImages();

    expect(await readdir(legacyDirectory)).toEqual(['custom-cover.png']);
    expect(await getWheelImageAsDataUrl(filename)).toBe(
      `data:image/png;base64,${encoded}`
    );
  });
});
